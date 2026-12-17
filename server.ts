import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import { characterFields, type CharacterPreset } from './src/utils/characterTransfer.ts';
import { resolveGeminiVoiceName } from './server/audio/geminiTtsAdapter.ts';
import { MultiTtsAdapter } from './server/audio/multiTtsAdapter.ts';
import { AudioStorageManager } from './server/audio/audioStorage.ts';
import {
  DialogueImportValidator,
  SUPPORTED_IMPORT_FORMAT,
} from './server/dialogueImportService.ts';
import { TimelineService } from './server/timelineService.ts';
import {
  ShotDirectorService,
  SHOT_PLAN_SCHEMA_VERSION,
} from './server/shotDirectorService.ts';
import {
  ProductionImportService,
  PRODUCTION_PROJECT_FORMAT,
} from './server/productionImportService.ts';
import { SceneDurationControllerService } from './server/sceneDurationControllerService.ts';
import { AudioProcessingService } from './server/audio/audioProcessingService.ts';
import { Phase3EAudioService } from './server/phase3eAudioService.ts';
import {
  Project,
  Character,
  Scene,
  Line,
  Shot,
  AIShotPreviewResponse,
  CanonicalExport,
  ProjectPromptPack,
  PromptPackShot,
  SystemStatus,
  DialogueImportFile,
  DialogueImportPreviewResponse,
  DialogueImportCommitPayload,
  DialogueImportCommitResponse,
  ProductionProjectReport,
  ProjectTrashItem,
  ProjectSnapshot,
  ProjectRestorePreview,
  RazorSplitRequest,
  RazorSplitResponse,
  AudioUploadResponse,
  InsertAudioClipRequest,
  TokenUsageEvent,
  TokenUsageStats,
  RuntimeVersionInfo,
} from './src/types/index.ts';

if (process.env.ZARANIM_DESKTOP !== '1') dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = process.env.ZARANIM_APP_DIR || path.dirname(__filename);

const app = express();
const PORT = process.env.ZARANIM_DESKTOP === '1' ? 39421 : Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.ZARANIM_DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const ttsAdapter = new MultiTtsAdapter();
const audioStorage = new AudioStorageManager(path.join(DATA_DIR, 'audio'));

if (process.env.ZARANIM_DESKTOP === '1') {
  app.use((req, res, next) => {
    const origin = 'http://127.0.0.1:39421';
    if (req.headers.host !== '127.0.0.1:39421' ||
        req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && req.headers.origin !== origin)) {
      res.sendStatus(403);
      return;
    }
    next();
  });
}

app.use(express.json({ limit: '10mb' }));
app.use((_req, res, next) => {
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Type, Content-Length');
  next();
});

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

interface DatabaseSchema {
  projects: Project[];
  characters: Character[];
  character_presets?: CharacterPreset[];
  scenes: Scene[];
  lines: Line[];
  shots: Shot[];
  reports: ProductionProjectReport[];
  snapshots: ProjectSnapshot[];
  speech_usage?: { total_tokens: number; requests: number };
  speech_usage_by_model?: Record<string, { requests: number; metered_requests: number; total_tokens: number }>;
  token_usage?: {
    lifetime_tokens: { prompt_tokens: number; candidates_tokens: number; total_tokens: number };
    tts_metrics: { total_characters: number; estimated_audio_tokens: number; total_audio_requests: number };
    total_ai_calls: number;
    recent_events: TokenUsageEvent[];
  };
}

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getInitialDemoData(): DatabaseSchema {
  const now = new Date().toISOString();
  const projectId = generateUUID();
  const char1Id = generateUUID();
  const char2Id = generateUUID();
  const char3Id = generateUUID();
  const sceneId = generateUUID();

  return {
    projects: [
      {
        id: projectId,
        title: 'ماجراهای زرند (پروژه نمونه)',
        language: 'fa-IR',
        style: 'پویانمایی کمدی اجتماعی - لهجه بومی زرند کرمان',
        is_demo: true,
        created_at: now,
        updated_at: now,
      },
    ],
    characters: [
      {
        id: char1Id,
        project_id: projectId,
        name: 'عمو حسن',
        description: 'پیرمرد شوخ‌طبع، ریش‌سفید محله، اهل کنایه‌های سنتی و شوخ‌طبعی کرمانی',
        accent: 'لهجه زرندی کرمان (اصطلاحات: هَمین‌جور، کِلوک، چه‌طو، وَرخیز)',
        voice_id: 'fa-IR-AmooHassan-Elderly',
        appearance_notes: 'کت شش‌دکمه گشاد خاکی‌رنگ، کلاه نمدی گرد قهوه‌ای، سبیل پرپشت خاکستری، عصای چوبی چنار',
        speaking_style: 'آرام اما با کنایه‌های ناگهانی، لحن نصیحت‌گونه همراه با شوخی و خنده',
        relationships: 'همسایه قدیمی استاد جعفر و دایی ناتنی مصیب',
        voice_name: 'Charon',
        voice_speed: 1.0,
        voice_pitch: 'default',
        voice_history: [],
        created_at: now,
        updated_at: now,
      },
      {
        id: char2Id,
        project_id: projectId,
        name: 'استاد جعفر',
        description: 'معمار و بنای سنتی و کاربلد زرند، همیشه در حال ساخت و ساز، وسواسی روی تراز دیوار',
        accent: 'لهجه زرندی غلیظ و پرانرژی',
        voice_id: 'fa-IR-OstadJafar-Mason',
        appearance_notes: 'کلاه لبه‌دار کارگری، کاپشن جین رنگ‌ورورفته، متر فلزی در جیب سینه، رد گچ روی شانه',
        speaking_style: 'سریع و هیجانی، تکیه‌کلام: «ای دیوار تا ابد تکون نمی‌خوره!»',
        relationships: 'رفیق پنجاه‌ساله عمو حسن و شاکی همیشگی از تذکرات شهرداری',
        voice_name: 'Fenrir',
        voice_speed: 1.0,
        voice_pitch: 'default',
        voice_history: [],
        created_at: now,
        updated_at: now,
      },
      {
        id: char3Id,
        project_id: projectId,
        name: 'مصیب (پلیس ساختمان)',
        description: 'مأمور مقرراتی اما قلباً مهربان واحد اجرائیات و کنترل ساختمان شهرداری زرند',
        accent: 'فارسی آمیخته با لهجه اداری-زرندی',
        voice_id: 'fa-IR-Mosayeb-Inspector',
        appearance_notes: 'کاپشن بادگیر سرمه‌ای با آرم شهرداری زرند، کلاه‌کاسکت سفید، دفترچه جریمه و خودکار آبی پشت گوش',
        speaking_style: 'رسمی و اداری همراه با عذرخواهی پنهان: «استاد جعفر پرونده‌تون رفت کمیسیون ماده صد!»',
        relationships: 'برادرزاده زن عمو حسن و بااحترام نسبت به پیشکسوتان محله',
        voice_name: 'Puck',
        voice_speed: 1.0,
        voice_pitch: 'default',
        voice_history: [],
        created_at: now,
        updated_at: now,
      },
    ],
    scenes: [
      {
        id: sceneId,
        project_id: projectId,
        title: 'کوچه باغ پسته و دیوار استاد جعفر',
        description: 'غروب آفتاب در کوچه باغ‌های زرند، استاد جعفر در حال اضافه کردن تیغه آجری است که صدای موتور گازی مصیب می‌آید.',
        ord: 0,
        target_duration_ms: 45000,
        location: 'کوچه باغ قدیمی زرند با دیوارهای کاهگلی و درختان پسته، ساعت ۶ عصر',
        created_at: now,
        updated_at: now,
      },
    ],
    lines: [
      {
        id: generateUUID(),
        scene_id: sceneId,
        character_id: char1Id,
        text: 'جعفر جان، زودتر کار رو تموم کن! صدای موتور مصیب از سر کوچه میاد، باز گیر می‌ده به پروانه ساخت!',
        emotion: 'worried',
        delivery: 'urgent',
        ord: 0,
        start_ms: 0,
        end_ms: 4500,
        revision: 1,
        created_at: now,
        updated_at: now,
      },
      {
        id: generateUUID(),
        scene_id: sceneId,
        character_id: char2Id,
        text: 'نترس عمو حسن! این دیوار رو با تراز لیزری چشم خودم چیدم، شهردار کل استان هم بیاد عیب نمی‌تونه بگیره!',
        emotion: 'confident',
        delivery: 'sarcastic',
        ord: 1,
        start_ms: 5000,
        end_ms: 10200,
        revision: 1,
        created_at: now,
        updated_at: now,
      },
      {
        id: generateUUID(),
        scene_id: sceneId,
        character_id: char3Id,
        text: 'سلام بر اهالی محترم و اساتید معماری! استاد جعفر، بازم بدون مجوز پیش‌روی کردید تو حریم کوچه؟',
        emotion: 'serious',
        delivery: 'calm',
        ord: 2,
        start_ms: 11000,
        end_ms: 16500,
        revision: 1,
        created_at: now,
        updated_at: now,
      },
      {
        id: generateUUID(),
        scene_id: sceneId,
        character_id: char1Id,
        text: 'مصیب جان قربون اون موتور بی‌صدا برم! این دیوار نیس که، بادگیر سنتی برا خنک شدن کوچه ساختیم!',
        emotion: 'playful',
        delivery: 'laughing',
        ord: 3,
        start_ms: 17000,
        end_ms: 22000,
        revision: 1,
        created_at: now,
        updated_at: now,
      },
    ],
    shots: [],
    reports: [],
    snapshots: [],
    token_usage: {
      lifetime_tokens: { prompt_tokens: 2850, candidates_tokens: 1200, total_tokens: 4050 },
      tts_metrics: { total_characters: 340, estimated_audio_tokens: 98, total_audio_requests: 3 },
      total_ai_calls: 4,
      recent_events: [
        {
          id: generateUUID(),
          timestamp: now,
          action: 'dialogue_generation',
          action_label: 'تولید هوشمند دیالوگ سناریوی نمونه زرند',
          model: 'gemini-3.8-flash',
          prompt_tokens: 1850,
          candidates_tokens: 820,
          total_tokens: 2670,
        },
        {
          id: generateUUID(),
          timestamp: now,
          action: 'tts_speech',
          action_label: 'تولید گفتار صوتی پیش‌نمایش (صدای Charon)',
          model: 'gemini-3.8-flash-lite-tts',
          prompt_tokens: 45,
          candidates_tokens: 45,
          total_tokens: 45,
        },
      ],
    },
  };
}

class StorageManager {
  private db: DatabaseSchema;

  constructor() {
    this.db = this.load();
  }

  private load(): DatabaseSchema {
    try {
      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const data = JSON.parse(raw);
        if (data.projects && data.characters && data.scenes && data.lines) {
          if (!Array.isArray(data.shots)) data.shots = [];
          if (!Array.isArray(data.reports)) data.reports = [];
          if (!Array.isArray(data.snapshots)) data.snapshots = [];
          if (!data.token_usage) {
            data.token_usage = {
              lifetime_tokens: { prompt_tokens: 0, candidates_tokens: 0, total_tokens: 0 },
              tts_metrics: { total_characters: 0, estimated_audio_tokens: 0, total_audio_requests: 0 },
              total_ai_calls: 0,
              recent_events: [],
            };
          }
          return data;
        }
      }
    } catch (e) {
      console.error('Failed to read db file, initializing default demo data', e);
    }
    const demo = getInitialDemoData();
    this.saveDirect(demo);
    return demo;
  }

  private saveDirect(data: DatabaseSchema): void {
    const tempFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tempFile, DB_FILE);
  }

  public save(): void {
    this.saveDirect(this.db);
  }

  public getDb(): DatabaseSchema {
    return this.db;
  }

  public resetDemo(): Project {
    const demo = getInitialDemoData();
    // remove existing demo project if any
    this.db.projects = this.db.projects.filter((p) => !p.is_demo);
    const demoProjId = demo.projects[0].id;
    this.db.characters = this.db.characters.filter((c) => c.project_id !== demoProjId);
    this.db.scenes = this.db.scenes.filter((s) => s.project_id !== demoProjId);
    this.db.lines = this.db.lines.filter((l) => !demo.scenes.some((ds) => ds.id === l.scene_id));
    this.db.shots = this.db.shots.filter((s) => s.project_id !== demoProjId);
    // Add demo items
    this.db.projects.unshift(demo.projects[0]);
    this.db.characters.push(...demo.characters);
    this.db.scenes.push(...demo.scenes);
    this.db.lines.push(...demo.lines);
    this.save();
    return demo.projects[0];
  }
}

const storage = new StorageManager();

const APP_VERSION: string = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version;
const APP_RELEASE_TAG = `v${APP_VERSION}`;
const BUILD_DATE = '2026-10-22';

// In-memory session token tracker
const sessionTokenTracker = {
  prompt_tokens: 0,
  candidates_tokens: 0,
  total_tokens: 0,
};

function recordTokenUsage(params: {
  action: 'dialogue_generation' | 'shot_director' | 'tts_speech' | 'other';
  action_label: string;
  model: string;
  prompt_tokens: number;
  candidates_tokens: number;
  total_tokens: number;
}) {
  const db = storage.getDb();
  if (!db.token_usage) {
    db.token_usage = {
      lifetime_tokens: { prompt_tokens: 0, candidates_tokens: 0, total_tokens: 0 },
      tts_metrics: { total_characters: 0, estimated_audio_tokens: 0, total_audio_requests: 0 },
      total_ai_calls: 0,
      recent_events: [],
    };
  }

  // Update session counters
  sessionTokenTracker.prompt_tokens += Math.max(0, params.prompt_tokens);
  sessionTokenTracker.candidates_tokens += Math.max(0, params.candidates_tokens);
  sessionTokenTracker.total_tokens += Math.max(0, params.total_tokens);

  // Update persistent lifetime counters
  db.token_usage.lifetime_tokens.prompt_tokens += Math.max(0, params.prompt_tokens);
  db.token_usage.lifetime_tokens.candidates_tokens += Math.max(0, params.candidates_tokens);
  db.token_usage.lifetime_tokens.total_tokens += Math.max(0, params.total_tokens);
  db.token_usage.total_ai_calls += 1;

  const event: TokenUsageEvent = {
    id: generateUUID(),
    timestamp: new Date().toISOString(),
    action: params.action,
    action_label: params.action_label,
    model: params.model,
    prompt_tokens: Math.max(0, params.prompt_tokens),
    candidates_tokens: Math.max(0, params.candidates_tokens),
    total_tokens: Math.max(0, params.total_tokens),
  };

  if (!Array.isArray(db.token_usage.recent_events)) {
    db.token_usage.recent_events = [];
  }
  db.token_usage.recent_events.unshift(event);
  if (db.token_usage.recent_events.length > 50) {
    db.token_usage.recent_events.pop();
  }

  storage.save();
}

function recordTtsSpeechUsage(_charCount: number, _voiceName: string, modelName: string, usageTokens?: number) {
  const db = storage.getDb();
  db.speech_usage_by_model ??= {};
  const entry = db.speech_usage_by_model[modelName] ??= { requests: 0, metered_requests: 0, total_tokens: 0 };
  entry.requests += 1;
  // Only provider-reported usage is counted. Some engines do not return token usage.
  if (Number.isSafeInteger(usageTokens) && usageTokens! >= 0) {
    entry.total_tokens += usageTokens!;
    entry.metered_requests += 1;
    db.speech_usage ??= { total_tokens: 0, requests: 0 };
    db.speech_usage.total_tokens += usageTokens!;
    db.speech_usage.requests += 1;
  }
  storage.save();
}

function getTokenStats(): TokenUsageStats {
  const db = storage.getDb();
  const def = {
    lifetime_tokens: { prompt_tokens: 0, candidates_tokens: 0, total_tokens: 0 },
    tts_metrics: { total_characters: 0, estimated_audio_tokens: 0, total_audio_requests: 0 },
    total_ai_calls: 0,
    recent_events: [],
  };
  const tu = db.token_usage || def;
  return {
    session_tokens: { ...sessionTokenTracker },
    lifetime_tokens: { ...tu.lifetime_tokens },
    tts_metrics: { ...tu.tts_metrics },
    total_ai_calls: tu.total_ai_calls,
    last_updated: new Date().toISOString(),
    recent_events: tu.recent_events || [],
  };
}

function getRuntimeVersionInfo(): RuntimeVersionInfo {
  const apiKey = process.env.GEMINI_API_KEY;
  const geminiConfigured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  const configuredModel = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  const configuredTtsModel = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';

  return {
    app_version: APP_VERSION,
    app_name: 'دیالوگ',
    engine_name: 'Dialogue Studio AI Core Engine',
    release_tag: APP_RELEASE_TAG,
    build_date: BUILD_DATE,
    active_text_model: configuredModel,
    active_tts_model: configuredTtsModel,
    tts_provider: ttsAdapter.getProviderName(),
    schema_versions: {
      dialogue_schema: '1.0',
      shot_director_schema: SHOT_PLAN_SCHEMA_VERSION,
      production_schema: PRODUCTION_PROJECT_FORMAT,
    },
    environment: process.env.NODE_ENV === 'production' ? 'Production (AI Studio Cloud)' : 'Development (Vite + Express)',
    gemini_connected: geminiConfigured,
  };
}

// ================= API ENDPOINTS =================

// Health
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'Dialogue Studio AI Backend',
    version: APP_VERSION,
    runtime: getRuntimeVersionInfo(),
  });
});

// Live Token Usage Stats
app.get('/api/tokens', (_req, res) => {
  res.json({
    success: true,
    tokens: getTokenStats(),
    speech_usage: storage.getDb().speech_usage ?? { total_tokens: 0, requests: 0 },
    speech_usage_by_model: storage.getDb().speech_usage_by_model ?? {},
    runtime_version: getRuntimeVersionInfo(),
  });
});

// Reset session token counters
app.post('/api/tokens/reset', (_req, res) => {
  sessionTokenTracker.prompt_tokens = 0;
  sessionTokenTracker.candidates_tokens = 0;
  sessionTokenTracker.total_tokens = 0;
  res.json({
    success: true,
    message: 'شمارنده مصرف توکن‌های نشست جاری با موفقیت صفر شد.',
    tokens: getTokenStats(),
    runtime_version: getRuntimeVersionInfo(),
  });
});

// Runtime Version Info
app.get('/api/version', (_req, res) => {
  res.json(getRuntimeVersionInfo());
});

// Settings / System Status
app.get('/api/settings', (req, res) => {
  const db = storage.getDb();
  const apiKey = process.env.GEMINI_API_KEY;
  const geminiConfigured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  const configuredModel = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  const configuredTtsModel = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';

  let totalAudioFiles = 0;
  const audioDir = path.join(DATA_DIR, 'audio');
  if (fs.existsSync(audioDir)) {
    totalAudioFiles = fs.readdirSync(audioDir).filter((f) => !f.endsWith('.tmp')).length;
  }

  const status: SystemStatus = {
    status: 'ok',
    gemini_configured: geminiConfigured,
    model: configuredModel,
    tts_model: configuredTtsModel,
    tts_provider: ttsAdapter.getProviderName(),
    storage_type: 'server-json-atomic',
    total_projects: db.projects.length,
    total_characters: db.characters.length,
    total_scenes: db.scenes.length,
    total_lines: db.lines.length,
    total_audio_assets: totalAudioFiles,
    tokens: getTokenStats(),
    runtime_version: getRuntimeVersionInfo(),
  };
  res.json(status);
});

// List Projects (Filter out soft-deleted projects by default)
app.get('/api/projects', (req, res) => {
  const db = storage.getDb();
  const includeDeleted = req.query.include_deleted === 'true';
  const filtered = db.projects.filter((p) => includeDeleted || !p.is_deleted);
  // Sort projects descending by created_at
  const list = [...filtered].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  res.json(list);
});

// Create Project
app.post('/api/projects', (req, res) => {
  const { title, language = 'fa-IR', style = 'پویانمایی کمدی - استودیو' } = req.body;
  if (!title || !title.trim()) {
    return res.status(400).json({ error: 'عنوان پروژه الزامی است.' });
  }

  const now = new Date().toISOString();
  const newProject: Project = {
    id: generateUUID(),
    title: title.trim(),
    language,
    style,
    is_demo: false,
    created_at: now,
    updated_at: now,
  };

  const db = storage.getDb();
  db.projects.unshift(newProject);
  storage.save();

  res.status(201).json(newProject);
});

// List Trashed Projects with Impact Summary
app.get('/api/projects/trash', (req, res) => {
  const db = storage.getDb();
  const trashed = db.projects.filter((p) => p.is_deleted);
  const trashItems: ProjectTrashItem[] = trashed.map((p) => {
    const chars = db.characters.filter((c) => c.project_id === p.id);
    const scns = db.scenes.filter((s) => s.project_id === p.id);
    const scnIds = new Set(scns.map((s) => s.id));
    const lns = db.lines.filter((l) => scnIds.has(l.scene_id));
    const shts = db.shots.filter((s) => s.project_id === p.id);
    const audioAssets = new Set(lns.map((l) => l.audio_asset_id).filter(Boolean));

    return {
      id: p.id,
      title: p.title,
      language: p.language,
      style: p.style,
      is_demo: p.is_demo,
      deleted_at: p.deleted_at || p.updated_at,
      created_at: p.created_at,
      impact_summary: {
        characters_count: chars.length,
        scenes_count: scns.length,
        lines_count: lns.length,
        shots_count: shts.length,
        audio_assets_count: audioAssets.size,
      },
    };
  });

  res.json(trashItems);
});

// Reset Demo Project
app.post('/api/projects/reset-demo', (req, res) => {
  const db = storage.getDb();
  const demoData = getInitialDemoData();

  const existingDemo = db.projects.find((p) => p.is_demo);
  if (existingDemo) {
    const demoSceneIds = new Set(
      db.scenes.filter((s) => s.project_id === existingDemo.id).map((s) => s.id)
    );
    db.lines = db.lines.filter((l) => !demoSceneIds.has(l.scene_id));
    db.scenes = db.scenes.filter((s) => s.project_id !== existingDemo.id);
    db.characters = db.characters.filter((c) => c.project_id !== existingDemo.id);
    db.shots = db.shots.filter((s) => s.project_id !== existingDemo.id);
    db.snapshots = db.snapshots.filter((s) => s.project_id !== existingDemo.id);
    const idx = db.projects.indexOf(existingDemo);
    if (idx !== -1) db.projects.splice(idx, 1);
  }

  db.projects.unshift(demoData.projects[0]);
  db.characters.push(...demoData.characters);
  db.scenes.push(...demoData.scenes);
  db.lines.push(...demoData.lines);
  storage.save();

  res.json(demoData.projects[0]);
});

// Get Project by ID
app.get('/api/projects/:id', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }
  res.json(project);
});

// Update Project
app.patch('/api/projects/:id', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const { title, language, style } = req.body;
  if (title !== undefined) project.title = title.trim();
  if (language !== undefined) project.language = language;
  if (style !== undefined) project.style = style;
  project.updated_at = new Date().toISOString();

  storage.save();
  res.json(project);
});

// Restore Trashed Project
app.post('/api/projects/:id/restore', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه مورد نظر یافت نشد.' });
  }

  project.is_deleted = false;
  project.deleted_at = null;
  project.updated_at = new Date().toISOString();
  storage.save();

  res.json({
    success: true,
    message: `پروژه «${project.title}» با تمام صحنه‌ها، کاراکترها و فایل‌های صوتی بازیابی شد.`,
    project,
  });
});

// Permanent Delete Project (Cascade + garbage collect only unreferenced assets)
app.delete('/api/projects/:id/permanent', (req, res) => {
  const db = storage.getDb();
  const projectId = req.params.id;
  const projectIndex = db.projects.findIndex((p) => p.id === projectId);
  if (projectIndex === -1) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const project = db.projects[projectIndex];

  // Gather all scenes, lines, characters, shots for this project
  const projectScenes = db.scenes.filter((s) => s.project_id === projectId);
  const sceneIds = new Set(projectScenes.map((s) => s.id));
  const projectLines = db.lines.filter((l) => sceneIds.has(l.scene_id));
  const projectAudioIds = new Set(
    projectLines.map((l) => l.audio_asset_id).filter((id): id is string => Boolean(id))
  );

  // Remove lines, scenes, characters, shots, snapshots
  db.lines = db.lines.filter((l) => !sceneIds.has(l.scene_id));
  db.scenes = db.scenes.filter((s) => s.project_id !== projectId);
  db.characters = db.characters.filter((c) => c.project_id !== projectId);
  db.shots = db.shots.filter((s) => s.project_id !== projectId);
  db.snapshots = db.snapshots.filter((s) => s.project_id !== projectId);
  db.projects.splice(projectIndex, 1);

  // Safe Garbage Collection: check if any of projectAudioIds is still referenced by OTHER projects
  const remainingAudioIds = new Set(
    db.lines.map((l) => l.audio_asset_id).filter((id): id is string => Boolean(id))
  );
  // Also check character preview assets
  db.characters.forEach((c) => {
    if (c.voice_preview_asset_id) remainingAudioIds.add(c.voice_preview_asset_id);
    if (c.voice_history) {
      c.voice_history.forEach((vh) => remainingAudioIds.add(vh.asset_id));
    }
  });

  let deletedAssetsCount = 0;
  for (const assetId of projectAudioIds) {
    if (!remainingAudioIds.has(assetId)) {
      audioStorage.deleteAudio(assetId);
      deletedAssetsCount++;
    }
  }

  storage.save();
  res.json({
    success: true,
    message: `پروژه «${project.title}» و تمام اطلاعات وابسته به صورت دائمی حذف شدند (${deletedAssetsCount} دارایی صوتی پاکسازی شد).`,
  });
});

// Soft Delete Project (Default Delete)
app.delete('/api/projects/:id', (req, res) => {
  const db = storage.getDb();
  const projectId = req.params.id;
  const project = db.projects.find((p) => p.id === projectId);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  // If permanent flag is explicitly passed
  if (req.query.permanent === 'true') {
    return res.redirect(307, `/api/projects/${projectId}/permanent`);
  }

  project.is_deleted = true;
  project.deleted_at = new Date().toISOString();
  project.updated_at = new Date().toISOString();
  storage.save();

  // Compute impact summary for response
  const chars = db.characters.filter((c) => c.project_id === projectId);
  const scns = db.scenes.filter((s) => s.project_id === projectId);
  const scnIds = new Set(scns.map((s) => s.id));
  const lns = db.lines.filter((l) => scnIds.has(l.scene_id));

  res.json({
    success: true,
    message: `پروژه «${project.title}» با موفقیت به سطل زباله منتقل شد و قابل بازیابی است.`,
    project,
    impact: {
      characters_count: chars.length,
      scenes_count: scns.length,
      lines_count: lns.length,
    },
  });
});

// Presets belong to the application, independently of any project.
app.get('/api/character-presets', (_req, res) => {
  res.json(storage.getDb().character_presets || []);
});
app.post('/api/character-presets', (req, res) => {
  try {
    const fields = characterFields(req.body);
    const preset: CharacterPreset = { ...fields, id: generateUUID(), created_at: new Date().toISOString() };
    const db = storage.getDb();
    (db.character_presets ||= []).push(preset);
    storage.save();
    res.status(201).json(preset);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'خطا در ذخیره شخصیت پیش‌فرض' });
  }
});
app.put('/api/character-presets/:id', (req, res) => {
  const db = storage.getDb();
  const preset = db.character_presets?.find(p => p.id === req.params.id);
  if (!preset) return res.status(404).json({ error: 'شخصیت پیش‌فرض یافت نشد.' });
  try {
    Object.assign(preset, characterFields(req.body));
    storage.save();
    res.json(preset);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'اطلاعات نامعتبر است.' });
  }
});
app.delete('/api/character-presets/:id', (req, res) => {
  const db = storage.getDb();
  const index = db.character_presets?.findIndex(p => p.id === req.params.id) ?? -1;
  if (index < 0) return res.status(404).json({ error: 'شخصیت پیش‌فرض یافت نشد.' });
  db.character_presets!.splice(index, 1);
  storage.save();
  res.json({ success: true });
});

// List Project Characters
app.get('/api/projects/:id/characters', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const chars = db.characters.filter((c) => c.project_id === req.params.id);
  res.json(chars);
});

// Create Character
app.post('/api/projects/:id/characters', (req, res) => {
  const db = storage.getDb();
  const projectId = req.params.id;
  const project = db.projects.find((p) => p.id === projectId);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const {
    name,
    description = '',
    accent = 'fa-IR',
    voice_id = null,
    appearance_notes = '',
    speaking_style = '',
    relationships = '',
    voice_name = 'Puck',
    voice_speed = 1.0,
    voice_pitch = 'default',
    image_url = null,
  } = req.body;

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'نام شخصیت الزامی است.' });
  }

  const now = new Date().toISOString();
  const newChar: Character = {
    id: generateUUID(),
    project_id: projectId,
    name: name.trim(),
    description: description.trim(),
    accent: accent.trim(),
    voice_id: voice_id || null,
    appearance_notes: appearance_notes.trim(),
    speaking_style: speaking_style.trim(),
    relationships: relationships.trim(),
    voice_name: voice_name || 'Puck',
    voice_speed: typeof voice_speed === 'number' ? voice_speed : 1.0,
    voice_pitch: voice_pitch || 'default',
    image_url: image_url || null,
    voice_history: [],
    created_at: now,
    updated_at: now,
  };

  db.characters.push(newChar);
  storage.save();
  res.status(201).json(newChar);
});

// Update Character
app.patch('/api/characters/:id', (req, res) => {
  const db = storage.getDb();
  const char = db.characters.find((c) => c.id === req.params.id);
  if (!char) {
    return res.status(404).json({ error: 'شخصیت یافت نشد.' });
  }

  const {
    name,
    description,
    accent,
    voice_id,
    appearance_notes,
    speaking_style,
    relationships,
    voice_name,
    voice_speed,
    voice_pitch,
    image_url,
  } = req.body;

  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'نام شخصیت نمی‌تواند خالی باشد.' });
    }
    char.name = name.trim();
  }
  if (description !== undefined) char.description = description;
  if (accent !== undefined) char.accent = accent;
  if (voice_id !== undefined) char.voice_id = voice_id;
  if (appearance_notes !== undefined) char.appearance_notes = appearance_notes;
  if (speaking_style !== undefined) char.speaking_style = speaking_style;
  if (relationships !== undefined) char.relationships = relationships;
  if (voice_name !== undefined) char.voice_name = voice_name;
  if (voice_speed !== undefined) char.voice_speed = typeof voice_speed === 'number' ? voice_speed : 1.0;
  if (voice_pitch !== undefined) char.voice_pitch = voice_pitch;
  if (image_url !== undefined) char.image_url = image_url;
  char.updated_at = new Date().toISOString();

  storage.save();
  res.json(char);
});

// Delete Character
app.delete('/api/characters/:id', (req, res) => {
  const db = storage.getDb();
  const charId = req.params.id;
  const charIndex = db.characters.findIndex((c) => c.id === charId);
  if (charIndex === -1) {
    return res.status(404).json({ error: 'شخصیت یافت نشد.' });
  }

  // Invariant check: is character used in any line?
  const linesUsingChar = db.lines.filter((l) => l.character_id === charId);
  if (linesUsingChar.length > 0 && req.query.force !== 'true') {
    return res.status(400).json({
      error: 'character_in_use',
      message: `این شخصیت در ${linesUsingChar.length} سطر دیالوگ استفاده شده است. ابتدا دیالوگ‌ها را ویرایش کنید یا با تایید حذف اجباری ادامه دهید.`,
      usage_count: linesUsingChar.length,
    });
  }

  // If force delete, remove or reassign lines
  if (linesUsingChar.length > 0) {
    db.lines = db.lines.filter((l) => l.character_id !== charId);
  }

  db.characters.splice(charIndex, 1);
  storage.save();
  res.json({ success: true, message: 'شخصیت با موفقیت حذف شد.' });
});

// List Project Scenes
app.get('/api/projects/:id/scenes', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const scenes = db.scenes
    .filter((s) => s.project_id === req.params.id)
    .sort((a, b) => a.ord - b.ord);

  res.json(scenes);
});

// Create Scene
app.post('/api/projects/:id/scenes', (req, res) => {
  const db = storage.getDb();
  const projectId = req.params.id;
  const project = db.projects.find((p) => p.id === projectId);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const { title, description = '', ord, target_duration_ms, location } = req.body;
  if (!title || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'عنوان صحنه الزامی است.' });
  }

  const existingScenes = db.scenes.filter((s) => s.project_id === projectId);
  const nextOrd = typeof ord === 'number' ? ord : existingScenes.length;
  const now = new Date().toISOString();

  const newScene: Scene = {
    id: generateUUID(),
    project_id: projectId,
    title: title.trim(),
    description: description.trim(),
    ord: nextOrd,
    target_duration_ms: typeof target_duration_ms === 'number' ? target_duration_ms : null,
    location: location?.trim() || null,
    created_at: now,
    updated_at: now,
  };

  db.scenes.push(newScene);
  storage.save();
  res.status(201).json(newScene);
});

// Update Scene
app.patch('/api/scenes/:id', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه یافت نشد.' });
  }

  const { title, description, ord, target_duration_ms, location } = req.body;
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'عنوان صحنه نمی‌تواند خالی باشد.' });
    }
    scene.title = title.trim();
  }
  if (description !== undefined) scene.description = description;
  if (ord !== undefined && typeof ord === 'number') scene.ord = ord;
  if (target_duration_ms !== undefined) {
    scene.target_duration_ms =
      typeof target_duration_ms === 'number' ? target_duration_ms : null;
  }
  if (location !== undefined) scene.location = location ? location.trim() : null;
  scene.updated_at = new Date().toISOString();

  storage.save();
  res.json(scene);
});

// Delete Scene (Cascade Lines)
app.delete('/api/scenes/:id', (req, res) => {
  const db = storage.getDb();
  const sceneId = req.params.id;
  const sceneIndex = db.scenes.findIndex((s) => s.id === sceneId);
  if (sceneIndex === -1) {
    return res.status(404).json({ error: 'صحنه یافت نشد.' });
  }

  db.lines = db.lines.filter((l) => l.scene_id !== sceneId);
  db.scenes.splice(sceneIndex, 1);
  storage.save();
  res.json({ success: true, message: 'صحنه و دیالوگ‌های آن با موفقیت حذف شدند.' });
});

// List Scene Lines
app.get('/api/scenes/:id/lines', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه یافت نشد.' });
  }

  const lines = db.lines
    .filter((l) => l.scene_id === req.params.id)
    .sort((a, b) => a.ord - b.ord);

  // Self-healing: verify physical audio file existence on disk
  let changed = false;
  for (const line of lines) {
    if (line.audio_asset_id) {
      const audioPath = audioStorage.getAudioPath(line.audio_asset_id);
      if (!audioPath || !fs.existsSync(audioPath)) {
        line.audio_asset_id = null;
        line.audio_status = 'none';
        line.audio_duration_ms = null;
        changed = true;
      }
    }
  }
  if (changed) {
    storage.save();
  }

  res.json(lines);
});

// Create Line
app.post('/api/scenes/:id/lines', (req, res) => {
  const db = storage.getDb();
  const sceneId = req.params.id;
  const scene = db.scenes.find((s) => s.id === sceneId);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه یافت نشد.' });
  }

  const {
    character_id,
    text,
    emotion = 'neutral',
    delivery = 'natural',
    ord,
    start_ms = null,
    end_ms = null,
  } = req.body;

  // Invariant 1: Character must belong to the SAME project as the scene
  const character = db.characters.find((c) => c.id === character_id);
  if (!character || character.project_id !== scene.project_id) {
    return res.status(400).json({
      error: 'invalid_character',
      message: 'شخصیت انتخاب‌شده متعلق به این پروژه نیست یا معتبر نمی‌باشد.',
    });
  }

  // Invariant 2: Text cannot be blank
  if (!text || typeof text !== 'string' || !text.trim()) {
    return res.status(400).json({
      error: 'blank_text',
      message: 'متن دیالوگ الزامی است و نمی‌تواند خالی باشد.',
    });
  }

  // Invariant 3: Timing validation
  if (start_ms !== null && end_ms !== null) {
    if (typeof start_ms !== 'number' || typeof end_ms !== 'number' || end_ms < start_ms) {
      return res.status(400).json({
        error: 'invalid_timing',
        message: 'زمان پایان دیالوگ نمی‌تواند کمتر از زمان شروع باشد.',
      });
    }
  }

  const existingLines = db.lines.filter((l) => l.scene_id === sceneId);
  const nextOrd = typeof ord === 'number' ? ord : existingLines.length;
  const now = new Date().toISOString();

  const newLine: Line = {
    id: generateUUID(),
    scene_id: sceneId,
    character_id,
    text: text.trim(),
    emotion: emotion.trim() || 'neutral',
    delivery: delivery.trim() || 'natural',
    ord: nextOrd,
    start_ms: typeof start_ms === 'number' ? start_ms : null,
    end_ms: typeof end_ms === 'number' ? end_ms : null,
    revision: 1,
    created_at: now,
    updated_at: now,
  };

  db.lines.push(newLine);
  storage.save();
  res.status(201).json(newLine);
});

// Get Line by ID
app.get('/api/lines/:id', (req, res) => {
  const db = storage.getDb();
  const line = db.lines.find((l) => l.id === req.params.id);
  if (!line) {
    return res.status(404).json({ error: 'دیالوگ یافت نشد.' });
  }
  res.json(line);
});

// Update Line with Optimistic Concurrency Control (expected_revision)
const handleUpdateLineRequest = (req: any, res: any) => {
  const db = storage.getDb();
  const line = db.lines.find((l) => l.id === req.params.id);
  if (!line) {
    return res.status(404).json({ error: 'دیالوگ یافت نشد.' });
  }

  const scene = db.scenes.find((s) => s.id === line.scene_id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه والد یافت نشد.' });
  }

  const {
    text,
    character_id,
    emotion,
    delivery,
    ord,
    start_ms,
    end_ms,
    expected_revision,
    is_locked,
    is_muted,
  } = req.body;

  // Invariant: expected_revision is required
  if (expected_revision === undefined || typeof expected_revision !== 'number') {
    return res.status(400).json({
      error: 'missing_revision',
      message: 'فیلد expected_revision برای کنترل همزمانی نسخه الزامی است.',
    });
  }

  // Invariant: Optimistic locking (Stale revision -> 409 Conflict)
  if (line.revision !== expected_revision) {
    return res.status(409).json({
      error: 'stale_revision',
      message: `تعارض در نسخه: این سطر تغییر یافته است (نسخه فعلی: ${line.revision}، نسخه ارسالی شما: ${expected_revision}). لطفاً صفحه را تازه‌سازی کنید.`,
      current_revision: line.revision,
      current_line: line,
    });
  }

  // Invariant: Text validation
  if (text !== undefined) {
    if (typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({
        error: 'blank_text',
        message: 'متن دیالوگ نمی‌تواند خالی باشد.',
      });
    }
    line.text = text.trim();
  }

  // Invariant: Character must belong to the same project
  if (character_id !== undefined && character_id !== line.character_id) {
    const char = db.characters.find((c) => c.id === character_id);
    if (!char || char.project_id !== scene.project_id) {
      return res.status(400).json({
        error: 'invalid_character',
        message: 'شخصیت انتخاب‌شده متعلق به این پروژه نیست.',
      });
    }
    line.character_id = character_id;
  }

  // Timing check
  const newStart = start_ms !== undefined ? start_ms : line.start_ms;
  const newEnd = end_ms !== undefined ? end_ms : line.end_ms;
  if (newStart !== null && newEnd !== null && newEnd < newStart) {
    return res.status(400).json({
      error: 'invalid_timing',
      message: 'زمان پایان نمی‌تواند قبل از زمان شروع باشد.',
    });
  }

  if (start_ms !== undefined) line.start_ms = typeof start_ms === 'number' ? start_ms : null;
  if (end_ms !== undefined) line.end_ms = typeof end_ms === 'number' ? end_ms : null;
  if (emotion !== undefined) line.emotion = emotion;
  if (delivery !== undefined) line.delivery = delivery;
  if (ord !== undefined && typeof ord === 'number') line.ord = ord;
  if (is_locked !== undefined) line.is_locked = Boolean(is_locked);
  if (is_muted !== undefined) line.is_muted = Boolean(is_muted);
  if (req.body.audio_asset_id !== undefined) line.audio_asset_id = req.body.audio_asset_id;
  if (req.body.audio_duration_ms !== undefined) line.audio_duration_ms = req.body.audio_duration_ms;
  if (req.body.audio_status !== undefined) line.audio_status = req.body.audio_status;

  // Increment revision on successful edit
  line.revision += 1;
  line.updated_at = new Date().toISOString();

  storage.save();
  res.json(line);
};

app.patch('/api/lines/:id', handleUpdateLineRequest);
app.put('/api/lines/:id', handleUpdateLineRequest);

// Delete Line
app.delete('/api/lines/:id', (req, res) => {
  const db = storage.getDb();
  const lineIndex = db.lines.findIndex((l) => l.id === req.params.id);
  if (lineIndex === -1) {
    return res.status(404).json({ error: 'دیالوگ یافت نشد.' });
  }

  db.lines.splice(lineIndex, 1);
  storage.save();
  res.json({ success: true, message: 'دیالوگ با موفقیت حذف شد.' });
});

// Reorder Lines in a scene
app.post('/api/scenes/:id/reorder-lines', (req, res) => {
  const { line_ids } = req.body;
  if (!Array.isArray(line_ids)) {
    return res.status(400).json({ error: 'لیست شناسه‌های دیالوگ الزامی است.' });
  }

  const db = storage.getDb();
  const sceneLines = db.lines.filter((l) => l.scene_id === req.params.id);

  line_ids.forEach((id: string, index: number) => {
    const l = sceneLines.find((line) => line.id === id);
    if (l) {
      l.ord = index;
    }
  });

  storage.save();
  res.json({ success: true });
});

// Reorder Scenes in a project
app.post('/api/projects/:id/reorder-scenes', (req, res) => {
  const { scene_ids } = req.body;
  if (!Array.isArray(scene_ids)) {
    return res.status(400).json({ error: 'لیست شناسه‌های صحنه الزامی است.' });
  }

  const db = storage.getDb();
  const projScenes = db.scenes.filter((s) => s.project_id === req.params.id);

  scene_ids.forEach((id: string, index: number) => {
    const s = projScenes.find((scene) => scene.id === id);
    if (s) {
      s.ord = index;
    }
  });

  storage.save();
  res.json({ success: true });
});

// ================= PHASE-3A: AUDIO & TTS ENDPOINTS =================

// List available voices
app.get('/api/audio/voices', (req, res) => {
  res.json({
    provider: ttsAdapter.getProviderName(),
    model: 'Gemini / Tiny-Ava / NestAPI',
    voices: ttsAdapter.getAvailableVoices(),
  });
});

// Cache map for generated voice sample previews
const voiceSampleCache = new Map<string, { assetId: string; modelUsed: string }>();

// Preview standalone voice sample directly from catalog
app.post('/api/audio/voices/:id/preview', async (req, res) => {
  const voiceId = ttsAdapter.getAvailableVoices().some(v=>v.id===req.params.id) ? req.params.id : resolveGeminiVoiceName(req.params.id);
  const voiceDesc = ttsAdapter.getAvailableVoices().find((v) => v.id === voiceId);

  const textToSpeak =
    req.body.text?.trim() ||
    voiceDesc?.sampleText ||
    `سلام، من صدای هوش مصنوعی ${voiceDesc?.name || voiceId} هستم.`;

  const cacheKey = `${voiceId}__${textToSpeak}`;
  const existingSample = voiceSampleCache.get(cacheKey);
  if (existingSample) {
    const audioPath = audioStorage.getAudioPath(existingSample.assetId);
    if (audioPath && fs.existsSync(audioPath)) {
      return res.json({
        success: true,
        voice_id: voiceId,
        preview_asset_id: existingSample.assetId,
        model_used: existingSample.modelUsed,
        audio_url: `/api/audio/${existingSample.assetId}`,
      });
    }
  }

  try {
    const result = await ttsAdapter.generateSpeech({
      text: textToSpeak,
      voiceName: voiceId,
      speakingRate: 1.0,
    });

    const assetId = `vsample-${voiceId.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${generateUUID().slice(0, 8)}`;
    audioStorage.saveAudio(assetId, result.audioBuffer, result.mimeType);
    voiceSampleCache.set(cacheKey, { assetId, modelUsed: result.modelUsed });

    recordTtsSpeechUsage(textToSpeak.length, voiceId, result.modelUsed, result.usageTokens);

    res.json({
      success: true,
      voice_id: voiceId,
      preview_asset_id: assetId,
      duration_ms: result.durationMs,
      voice_name: voiceId,
      model_used: result.modelUsed,
      audio_url: `/api/audio/${assetId}`,
    });
  } catch (err: any) {
    console.error(`Voice sample preview error for ${voiceId}:`, err);
    res.status(500).json({
      error: 'tts_generation_failed',
      message: err.message || 'خطا در تولید پیش‌نمایش صدای هوش مصنوعی',
    });
  }
});

// Preview voice for character
app.post('/api/characters/:id/preview-voice', async (req, res) => {
  const db = storage.getDb();
  const char = db.characters.find((c) => c.id === req.params.id);
  if (!char) {
    return res.status(404).json({ error: 'شخصیت مورد نظر یافت نشد.' });
  }

  const { voice_name, text } = req.body;
  const voiceToUse = voice_name || char.voice_name || 'Puck';
  const textToSpeak =
    text?.trim() || `سلام، من ${char.name} هستم. این نمونه صدای من برای استودیوی دیالوگ است.`;

  try {
    const result = await ttsAdapter.generateSpeech({
      text: textToSpeak,
      voiceName: voiceToUse,
      speakingRate: char.voice_speed || 1.0,
    });

    const assetId = `prev-${generateUUID()}`;
    audioStorage.saveAudio(assetId, result.audioBuffer, result.mimeType);

    char.voice_name = voiceToUse;
    char.voice_preview_asset_id = assetId;
    if (!char.voice_history) char.voice_history = [];
    char.voice_history.unshift({
      id: generateUUID(),
      asset_id: assetId,
      generated_at: new Date().toISOString(),
      text: textToSpeak,
      duration_ms: result.durationMs,
      voice_name: voiceToUse,
    });
    if (char.voice_history.length > 5) char.voice_history.pop();
    char.updated_at = new Date().toISOString();
    storage.save();

    recordTtsSpeechUsage(textToSpeak.length, voiceToUse, result.modelUsed, result.usageTokens);

    res.json({
      success: true,
      character_id: char.id,
      preview_asset_id: assetId,
      duration_ms: result.durationMs,
      voice_name: voiceToUse,
      audio_url: `/api/audio/${assetId}`,
    });
  } catch (err: any) {
    console.error('Voice preview error:', err);
    res.status(500).json({
      error: 'tts_generation_failed',
      message: err.message || 'خطا در تولید نمونه صدای آزمایشی با Gemini TTS',
    });
  }
});

// Generate Real Audio for Dialogue Line
app.post('/api/lines/:id/generate-audio', async (req, res) => {
  const db = storage.getDb();
  const line = db.lines.find((l) => l.id === req.params.id);
  if (!line) {
    return res.status(404).json({ error: 'سطر دیالوگ یافت نشد.' });
  }

  const { voice_name, expected_revision } = req.body;

  // Stale revision protection
  if (expected_revision !== undefined && line.revision !== expected_revision) {
    return res.status(409).json({
      error: 'stale_revision',
      message: `تعارض در نسخه: دیالوگ در نسخه ${line.revision} قرار دارد و نسخه ارسالی شما ${expected_revision} بود. لطفاً صفحه را تازه‌سازی کنید.`,
      current_revision: line.revision,
    });
  }

  if (!line.text || !line.text.trim()) {
    return res.status(400).json({
      error: 'blank_text',
      message: 'متن دیالوگ برای تولید صدا نمی‌تواند خالی باشد.',
    });
  }

  const char = db.characters.find((c) => c.id === line.character_id);
  const voiceToUse = voice_name || char?.voice_name || 'Puck';

  try {
    const result = await ttsAdapter.generateSpeech({
      text: line.text,
      voiceName: voiceToUse,
      emotion: line.emotion,
      delivery: line.delivery,
      speakingRate: char?.voice_speed || 1.0,
    });

    const assetId = generateUUID();
    audioStorage.saveAudio(assetId, result.audioBuffer, result.mimeType);

    // If an existing audio file exists for this line, clean it up
    if (line.audio_asset_id) {
      audioStorage.deleteAudio(line.audio_asset_id);
    }

    line.audio_asset_id = assetId;
    line.audio_duration_ms = result.durationMs;
    line.audio_status = 'ready';
    line.audio_error = null;
    line.audio_voice_name = voiceToUse;
    line.audio_model = result.modelUsed;
    line.audio_generated_at = new Date().toISOString();

    // Derive actual measured timing from audio
    if (line.start_ms === null) line.start_ms = 0;
    line.end_ms = line.start_ms + result.durationMs;

    line.revision += 1;
    line.updated_at = new Date().toISOString();
    storage.save();

    recordTtsSpeechUsage(line.text.length, voiceToUse, result.modelUsed || 'gemini-3.8-flash-lite-tts', result.usageTokens);

    res.json({
      success: true,
      line_id: line.id,
      audio_asset_id: assetId,
      duration_ms: result.durationMs,
      voice_name: voiceToUse,
      model_used: result.modelUsed,
      file_size_bytes: result.audioBuffer.length,
      audio_url: `/api/audio/${assetId}`,
    });
  } catch (err: any) {
    console.error('Line TTS generation error:', err);
    line.audio_status = 'failed';
    line.audio_error = err.message || 'خطا در تولید صدا';
    storage.save();

    res.status(500).json({
      error: 'tts_generation_failed',
      message: err.message || 'خطا در تولید صدای دیالوگ با سرویس Gemini TTS',
    });
  }
});

// Stream Audio file
app.get('/api/audio/:assetId', (req, res) => {
  const p = audioStorage.getAudioPath(req.params.assetId);
  if (!p || !fs.existsSync(p)) {
    return res.status(404).json({ error: 'فایل صوتی یافت نشد.' });
  }

  res.setHeader('Content-Type', p.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', 'inline');
  res.sendFile(p);
});

// Download Audio file
app.get('/api/audio/:assetId/download', (req, res) => {
  const p = audioStorage.getAudioPath(req.params.assetId);
  if (!p || !fs.existsSync(p)) {
    return res.status(404).json({ error: 'فایل صوتی یافت نشد.' });
  }

  res.setHeader('Content-Type', p.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav');
  res.download(p, `dialogue-${req.params.assetId}${path.extname(p)}`);
});

// Detach audio asset from dialogue line without deleting canonical dialogue text
app.post('/api/lines/:id/audio/detach', (req, res) => {
  const db = storage.getDb();
  const line = db.lines.find((l) => l.id === req.params.id);
  if (!line) {
    return res.status(404).json({ error: 'دیالوگ یافت نشد.' });
  }

  const { expected_revision } = req.body;
  if (typeof expected_revision === 'number' && line.revision !== expected_revision) {
    return res.status(409).json({
      error: 'stale_revision_conflict',
      message: `تعارض در نسخه: دیالوگ تغییر کرده است (نسخه فعلی: ${line.revision}، نسخه شما: ${expected_revision}).`,
      current_revision: line.revision,
    });
  }

  // Preserve canonical text, only detach audio association
  line.audio_asset_id = null;
  line.audio_status = 'none';
  line.audio_duration_ms = null;
  line.audio_voice_name = null;
  line.audio_model = null;
  line.audio_generated_at = null;
  line.timing_is_estimated = true;
  line.timing_source = 'audio_detached';
  line.revision += 1;
  line.updated_at = new Date().toISOString();

  storage.save();
  res.json({
    success: true,
    message: 'فایل صوتی با حفظ متن دیالوگ از سطر جدا شد.',
    line,
  });
});

// Remove Clip from timeline only
app.post('/api/scenes/:sceneId/clips/:lineId/remove', (req, res) => {
  const db = storage.getDb();
  const line = db.lines.find((l) => l.id === req.params.lineId && l.scene_id === req.params.sceneId);
  if (!line) {
    return res.status(404).json({ error: 'کلیپ دیالوگ در این صحنه یافت نشد.' });
  }

  // If this clip is a standalone audio or split segment, delete it cleanly
  if (line.origin === 'user_uploaded' || line.origin === 'split_segment' || line.is_standalone_audio) {
    const idx = db.lines.findIndex((l) => l.id === line.id);
    if (idx !== -1) db.lines.splice(idx, 1);
  } else {
    // For canonical dialogue line, reset timeline positioning & audio association from timeline without deleting line
    line.start_ms = null;
    line.end_ms = null;
    line.revision += 1;
    line.updated_at = new Date().toISOString();
  }

  storage.save();
  res.json({
    success: true,
    message: 'کلیپ صوتی از تایم‌لاین حذف شد.',
    line_id: req.params.lineId,
  });
});

// Safely delete audio asset from project storage (only after verifying no active references)
app.delete('/api/audio/:assetId', (req, res) => {
  const db = storage.getDb();
  const assetId = req.params.assetId;

  // Verify references across all dialogue lines
  const referencingLines = db.lines.filter((l) => l.audio_asset_id === assetId);
  // Also check character preview assets
  const referencingCharacters = db.characters.filter(
    (c) =>
      c.voice_preview_asset_id === assetId ||
      (c.voice_history && c.voice_history.some((vh) => vh.asset_id === assetId))
  );

  const force = req.query.force === 'true';

  if ((referencingLines.length > 0 || referencingCharacters.length > 0) && !force) {
    return res.status(400).json({
      error: 'asset_in_use',
      message: `این فایل صوتی در ${referencingLines.length} دیالوگ و ${referencingCharacters.length} کاراکتر در حال استفاده است. ابتدا اتصال آن را قطع کنید.`,
      referencing_lines_count: referencingLines.length,
      referencing_characters_count: referencingCharacters.length,
      referencing_line_ids: referencingLines.map((l) => l.id),
    });
  }

  // If force or no references, detach from any remaining before deleting file
  if (force) {
    for (const l of referencingLines) {
      l.audio_asset_id = null;
      l.audio_status = 'none';
      l.audio_duration_ms = null;
      l.revision += 1;
      l.updated_at = new Date().toISOString();
    }
  }

  const deleted = audioStorage.deleteAudio(assetId);
  storage.save();

  res.json({
    success: true,
    message: deleted
      ? 'فایل صوتی با موفقیت از حافظه پروژه حذف شد.'
      : 'ارجاعات فایل صوتی پاکسازی شد.',
    asset_id: assetId,
  });
});

// Delete audio from line (Standard line audio delete)
app.delete('/api/lines/:id/audio', (req, res) => {
  const db = storage.getDb();
  const line = db.lines.find((l) => l.id === req.params.id);
  if (!line) {
    return res.status(404).json({ error: 'دیالوگ یافت نشد.' });
  }

  const assetId = line.audio_asset_id;

  line.audio_asset_id = null;
  line.audio_duration_ms = null;
  line.audio_status = 'none';
  line.audio_error = null;
  line.audio_voice_name = null;
  line.audio_model = null;
  line.audio_generated_at = null;
  line.revision += 1;
  line.updated_at = new Date().toISOString();

  // Safe delete file only if no OTHER line references this assetId
  if (assetId) {
    const otherRefs = db.lines.filter((l) => l.id !== line.id && l.audio_asset_id === assetId);
    if (otherRefs.length === 0) {
      audioStorage.deleteAudio(assetId);
    }
  }

  storage.save();
  res.json({ success: true, message: 'فایل صوتی دیالوگ با موفقیت حذف شد.' });
});

// ================= PHASE 3B: AUDIO TIMELINE & SYNCHRONIZATION =================

// Audio Waveform Peaks endpoint
app.get('/api/audio/:assetId/waveform', (req, res) => {
  const p = audioStorage.getAudioPath(req.params.assetId);
  const points = Math.min(200, Math.max(20, Number(req.query.points) || 64));
  const peaks = TimelineService.extractWaveformPeaks(p, points);
  res.json({
    asset_id: req.params.assetId,
    points: peaks.length,
    peaks,
  });
});

// Get Scene Timeline
app.get('/api/scenes/:id/timeline', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const lines = db.lines.filter((l) => l.scene_id === scene.id);
  const characters = db.characters.filter((c) => c.project_id === scene.project_id);

  const timeline = TimelineService.compileSceneTimeline(
    scene,
    lines,
    characters,
    (assetId) => audioStorage.getAudioPath(assetId)
  );

  res.json(timeline);
});

// Update Scene Timeline (Optimistic concurrency + multi-clip positions)
app.put('/api/scenes/:id/timeline', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const { clips } = req.body;
  if (!Array.isArray(clips)) {
    return res.status(400).json({ error: 'لیست تغییرات تایم‌لاین الزامی است.' });
  }

  const sceneLines = db.lines.filter((l) => l.scene_id === scene.id);
  const lineMap = new Map<string, Line>();
  sceneLines.forEach((l) => lineMap.set(l.id, l));

  // 1. Validation pass: check existence, timing validity, and optimistic concurrency revisions
  for (const item of clips) {
    const line = lineMap.get(item.line_id);
    if (!line) {
      return res.status(400).json({
        error: 'line_not_found',
        message: `دیالوگ با شناسه ${item.line_id} در این صحنه یافت نشد.`,
      });
    }

    // Optimistic Concurrency Control
    if (typeof item.expected_revision === 'number' && line.revision !== item.expected_revision) {
      return res.status(409).json({
        error: 'stale_revision_conflict',
        message: `تعارض در نسخه: دیالوگ «${line.text.slice(0, 30)}...» همزمان توسط کاربر دیگر یا عملیات صوتی تغییر یافته است (نسخه فعلی: ${line.revision}، نسخه ارسالی شما: ${item.expected_revision}).`,
        line_id: line.id,
        current_revision: line.revision,
      });
    }

    if (typeof item.start_ms === 'number' && typeof item.end_ms === 'number' && item.end_ms <= item.start_ms) {
      return res.status(400).json({
        error: 'invalid_timing',
        message: `زمان پایان (${item.end_ms}ms) نمی‌تواند قبل یا مساوی با زمان شروع (${item.start_ms}ms) باشد.`,
      });
    }
  }

  // 2. Commit pass
  const now = new Date().toISOString();
  for (const item of clips) {
    const line = lineMap.get(item.line_id)!;
    if (typeof item.start_ms === 'number') line.start_ms = Math.max(0, Math.round(item.start_ms));
    if (typeof item.end_ms === 'number') line.end_ms = Math.max(line.start_ms || 0, Math.round(item.end_ms));
    if (typeof item.pause_before_ms === 'number') line.pause_before_ms = Math.max(0, Math.round(item.pause_before_ms));
    if (typeof item.pause_after_ms === 'number') line.pause_after_ms = Math.max(0, Math.round(item.pause_after_ms));

    // Manual positioning marks timing as user adjusted
    if (line.audio_status !== 'ready') {
      line.timing_is_estimated = true;
      line.timing_source = 'user_timeline_manual';
    }

    line.revision += 1;
    line.updated_at = now;
  }

  storage.save();

  const characters = db.characters.filter((c) => c.project_id === scene.project_id);
  const updatedTimeline = TimelineService.compileSceneTimeline(
    scene,
    db.lines.filter((l) => l.scene_id === scene.id),
    characters,
    (assetId) => audioStorage.getAudioPath(assetId)
  );

  res.json({
    success: true,
    message: 'تایم‌لاین صحنه با موفقیت به‌روزرسانی و ذخیره شد.',
    timeline: updatedTimeline,
  });
});

// Auto-layout Scene Timeline
app.post('/api/scenes/:id/timeline/auto-layout', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const lines = db.lines.filter((l) => l.scene_id === scene.id);
  const positions = TimelineService.computeSequentialPositions(lines);
  const now = new Date().toISOString();

  for (const pos of positions) {
    const line = lines.find((l) => l.id === pos.line_id);
    if (line) {
      line.start_ms = pos.start_ms;
      line.end_ms = pos.end_ms;
      if (line.audio_status !== 'ready') {
        line.timing_is_estimated = true;
        line.timing_source = 'auto_layout';
      }
      line.revision += 1;
      line.updated_at = now;
    }
  }

  storage.save();

  const characters = db.characters.filter((c) => c.project_id === scene.project_id);
  const updatedTimeline = TimelineService.compileSceneTimeline(
    scene,
    db.lines.filter((l) => l.scene_id === scene.id),
    characters,
    (assetId) => audioStorage.getAudioPath(assetId)
  );

  res.json({
    success: true,
    message: 'چینش خودکار زمان‌بندی صحنه انجام شد.',
    timeline: updatedTimeline,
  });
});

// ================= PHASE 3E: RAZOR TOOL, UNDO/REDO & SNAPSHOT RECOVERY =================

// Reset Scene Timeline to Default Auto-Layout / Zero offsets
app.post('/api/scenes/:id/timeline/reset', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const lines = db.lines.filter((l) => l.scene_id === scene.id);
  const positions = TimelineService.computeSequentialPositions(lines);
  const now = new Date().toISOString();

  // Reset all lines to clean sequential timing and reset sub-clip trims
  for (const pos of positions) {
    const line = lines.find((l) => l.id === pos.line_id);
    if (line) {
      line.start_ms = pos.start_ms;
      line.end_ms = pos.end_ms;
      line.source_in_ms = 0;
      line.source_out_ms = line.audio_duration_ms || pos.duration_ms;
      line.is_locked = false;
      line.is_muted = false;
      line.revision += 1;
      line.updated_at = now;
    }
  }

  storage.save();

  const characters = db.characters.filter((c) => c.project_id === scene.project_id);
  const resetTimeline = TimelineService.compileSceneTimeline(
    scene,
    db.lines.filter((l) => l.scene_id === scene.id),
    characters,
    (assetId) => audioStorage.getAudioPath(assetId)
  );

  res.json({
    success: true,
    message: 'تایم‌لاین صحنه با موفقیت به چینش استاندارد اولیه بازنشانی شد.',
    timeline: resetTimeline,
  });
});

// Razor Tool: Split clip at exact millisecond timeline position non-destructively
app.post('/api/scenes/:sceneId/razor/split', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.sceneId);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه یافت نشد.' });
  }

  const { clip_id_or_line_id, split_timeline_ms, expected_revision } = req.body as RazorSplitRequest;

  if (!clip_id_or_line_id || typeof split_timeline_ms !== 'number') {
    return res.status(400).json({ error: 'شناسه کلیپ و موقعیت برش به میلی‌ثانیه الزامی است.' });
  }

  // Extract clean line ID (in case passed as clip-xxxx)
  const lineId = clip_id_or_line_id.startsWith('clip-')
    ? clip_id_or_line_id.replace('clip-', '')
    : clip_id_or_line_id;

  const line = db.lines.find((l) => l.id === lineId && l.scene_id === scene.id);
  if (!line) {
    return res.status(404).json({ error: 'کلیپ صوتی مورد نظر در این صحنه یافت نشد.' });
  }

  if (line.is_locked) {
    return res.status(400).json({
      error: 'clip_locked',
      message: 'این کلیپ قفل شده است و امکان برش آن وجود ندارد.',
    });
  }

  if (typeof expected_revision === 'number' && line.revision !== expected_revision) {
    return res.status(409).json({
      error: 'stale_revision_conflict',
      message: `تعارض در نسخه: کلیپ تغییر یافته است (نسخه فعلی: ${line.revision}، نسخه شما: ${expected_revision}).`,
      current_revision: line.revision,
    });
  }

  try {
    const { firstLine, secondLine } = Phase3EAudioService.splitClipAtTimelineMs(
      line,
      split_timeline_ms,
      generateUUID
    );

    // Replace original line with first segment
    const lineIndex = db.lines.findIndex((l) => l.id === line.id);
    db.lines[lineIndex] = firstLine;

    // Insert second segment right after
    db.lines.splice(lineIndex + 1, 0, secondLine);

    storage.save();

    const characters = db.characters.filter((c) => c.project_id === scene.project_id);
    const updatedTimeline = TimelineService.compileSceneTimeline(
      scene,
      db.lines.filter((l) => l.scene_id === scene.id),
      characters,
      (assetId) => audioStorage.getAudioPath(assetId)
    );

    const response: RazorSplitResponse = {
      success: true,
      message: `برش صوتی در موقعیت ${split_timeline_ms}ms با موفقیت انجام شد و دو قطعه مستقل غیرمخرب ایجاد گردید.`,
      original_line_id: line.id,
      first_segment: firstLine,
      second_segment: secondLine,
      timeline: updatedTimeline,
    };

    res.json(response);
  } catch (err: any) {
    res.status(400).json({ error: 'split_failed', message: err.message });
  }
});

// Upload and Validate Local Audio (WAV or MP3 with raw binary or base64)
app.post('/api/audio/upload', async (req, res) => {
  const { file_name, file_base64 } = req.body;

  if (!file_name || !file_base64) {
    return res.status(400).json({ error: 'نام فایل و محتوای صوتی base64 الزامی است.' });
  }

  // Path traversal prevention & clean name
  const sanitizedName = path.basename(file_name).replace(/[^a-zA-Z0-9_\u0600-\u06FF.-]/g, '_');
  const buffer = Buffer.from(file_base64, 'base64');

  if (buffer.length > 25 * 1024 * 1024) {
    return res.status(400).json({ error: 'حجم فایل صوتی بیش از حد مجاز (حداکثر ۲۵ مگابایت) است.' });
  }

  const assetId = `up-${generateUUID()}`;
  const ext = path.extname(sanitizedName).toLowerCase();
  const mimeType = ext === '.mp3' ? 'audio/mpeg' : 'audio/wav';

  // Save to audio storage
  const stored = audioStorage.saveAudio(assetId, buffer, mimeType);

  try {
    const inspected = await Phase3EAudioService.inspectAudioFile(stored.filePath, sanitizedName);
    const waveformPeaks = TimelineService.extractWaveformPeaks(stored.filePath, 64);

    const response: AudioUploadResponse = {
      success: true,
      message: 'فایل صوتی محلی با موفقیت بارگذاری، اعتبارسنجی و آنالیز شد.',
      asset_id: assetId,
      file_name: sanitizedName,
      format: inspected.format,
      mime_type: inspected.mimeType,
      duration_ms: inspected.durationMs,
      sample_rate: inspected.sampleRate,
      channels: inspected.channels,
      waveform_peaks: waveformPeaks,
      audio_url: `/api/audio/${assetId}`,
      provenance: 'user_uploaded',
    };

    res.status(201).json(response);
  } catch (err: any) {
    audioStorage.deleteAudio(assetId);
    res.status(400).json({ error: 'audio_validation_failed', message: err.message });
  }
});

// Insert Uploaded Audio Clip into Scene Timeline Track
app.post('/api/scenes/:sceneId/clips/insert-audio', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.sceneId);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه یافت نشد.' });
  }

  const {
    asset_id,
    character_id,
    track_type = 'character',
    timeline_start_ms = 0,
    file_name = 'صوت بارگذاری‌شده',
    duration_ms = 3000,
    waveform_peaks,
  } = req.body as InsertAudioClipRequest;

  if (!asset_id) {
    return res.status(400).json({ error: 'شناسه فایل صوتی الزامی است.' });
  }

  // Ensure audio asset exists
  const audioPath = audioStorage.getAudioPath(asset_id);
  if (!audioPath || !fs.existsSync(audioPath)) {
    return res.status(404).json({ error: 'فایل صوتی در حافظه ذخیره‌سازی یافت نشد.' });
  }

  // Find character or fallback to first project character
  const projectChars = db.characters.filter((c) => c.project_id === scene.project_id);
  const targetCharId = character_id || (projectChars.length > 0 ? projectChars[0].id : generateUUID());

  const now = new Date().toISOString();
  const sceneLines = db.lines.filter((l) => l.scene_id === scene.id);
  const nextOrd = sceneLines.length;

  const newClipLine: Line = {
    id: generateUUID(),
    scene_id: scene.id,
    character_id: targetCharId,
    text: `[صوت کاربر: ${file_name}]`,
    emotion: 'neutral',
    delivery: 'natural',
    ord: nextOrd,
    start_ms: timeline_start_ms,
    end_ms: timeline_start_ms + duration_ms,
    revision: 1,
    audio_asset_id: asset_id,
    audio_status: 'ready',
    audio_duration_ms: duration_ms,
    audio_voice_name: 'کاربر (فایل محلی)',
    audio_model: 'user_uploaded',
    audio_generated_at: now,
    timing_is_estimated: false,
    timing_source: 'user_uploaded',
    origin: 'user_uploaded',
    is_standalone_audio: true,
    source_in_ms: 0,
    source_out_ms: duration_ms,
    pause_before_ms: 300,
    pause_after_ms: 0,
    created_at: now,
    updated_at: now,
  };

  db.lines.push(newClipLine);
  storage.save();

  const characters = db.characters.filter((c) => c.project_id === scene.project_id);
  const updatedTimeline = TimelineService.compileSceneTimeline(
    scene,
    db.lines.filter((l) => l.scene_id === scene.id),
    characters,
    (id) => audioStorage.getAudioPath(id)
  );

  res.status(201).json({
    success: true,
    message: 'فایل صوتی با موفقیت در ترک تایم‌لاین قرار گرفت.',
    line: newClipLine,
    timeline: updatedTimeline,
  });
});

// List Project Snapshots / Restore Points
app.get('/api/projects/:id/snapshots', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const snapshots = db.snapshots
    .filter((s) => s.project_id === project.id)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  res.json(snapshots);
});

// Create Project Snapshot / Restore Point
app.post('/api/projects/:id/snapshots', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const { label = 'نقطه بازیابی دستی', description = '' } = req.body;

  const chars = db.characters.filter((c) => c.project_id === project.id);
  const scns = db.scenes.filter((s) => s.project_id === project.id);
  const scnIds = new Set(scns.map((s) => s.id));
  const lns = db.lines.filter((l) => scnIds.has(l.scene_id));
  const shts = db.shots.filter((s) => s.project_id === project.id);
  const audioCount = new Set(lns.map((l) => l.audio_asset_id).filter(Boolean)).size;

  const snapshot: ProjectSnapshot = {
    id: `snap-${generateUUID()}`,
    project_id: project.id,
    label: label.trim(),
    description: description.trim(),
    created_at: new Date().toISOString(),
    author: 'کاربر سیستم',
    entities_summary: {
      scenes_count: scns.length,
      characters_count: chars.length,
      lines_count: lns.length,
      shots_count: shts.length,
      audio_assets_count: audioCount,
    },
    snapshot_data: {
      project: JSON.parse(JSON.stringify(project)),
      characters: JSON.parse(JSON.stringify(chars)),
      scenes: JSON.parse(JSON.stringify(scns)),
      lines: JSON.parse(JSON.stringify(lns)),
      shots: JSON.parse(JSON.stringify(shts)),
    },
  };

  db.snapshots.unshift(snapshot);
  storage.save();

  res.status(201).json({
    success: true,
    message: `نقطه بازیابی «${snapshot.label}» با موفقیت ذخیره گردید.`,
    snapshot,
  });
});

// Preview Project Restoration
app.get('/api/projects/:id/snapshots/:snapshotId/preview', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) return res.status(404).json({ error: 'پروژه یافت نشد.' });

  const snapshot = db.snapshots.find(
    (s) => s.id === req.params.snapshotId && s.project_id === project.id
  );
  if (!snapshot) return res.status(404).json({ error: 'نقطه بازیابی یافت نشد.' });

  const currentChars = db.characters.filter((c) => c.project_id === project.id);
  const currentScns = db.scenes.filter((s) => s.project_id === project.id);
  const currentScnIds = new Set(currentScns.map((s) => s.id));
  const currentLns = db.lines.filter((l) => currentScnIds.has(l.scene_id));
  const currentShts = db.shots.filter((s) => s.project_id === project.id);

  // Check physical audio file availability
  const snapAudioIds = snapshot.snapshot_data.lines
    .map((l) => l.audio_asset_id)
    .filter((id): id is string => Boolean(id));

  let availableAssets = 0;
  const missingAssetIds: string[] = [];
  for (const aid of snapAudioIds) {
    const p = audioStorage.getAudioPath(aid);
    if (p && fs.existsSync(p)) {
      availableAssets++;
    } else {
      missingAssetIds.push(aid);
    }
  }

  const preview: ProjectRestorePreview = {
    snapshot_id: snapshot.id,
    project_id: project.id,
    label: snapshot.label,
    created_at: snapshot.created_at,
    current_counts: {
      characters: currentChars.length,
      scenes: currentScns.length,
      lines: currentLns.length,
      shots: currentShts.length,
    },
    restored_counts: {
      characters: snapshot.snapshot_data.characters.length,
      scenes: snapshot.snapshot_data.scenes.length,
      lines: snapshot.snapshot_data.lines.length,
      shots: snapshot.snapshot_data.shots.length,
    },
    audio_status: {
      available_assets: availableAssets,
      missing_assets: missingAssetIds.length,
      missing_asset_ids: missingAssetIds,
    },
    safety_backup_id: `auto-backup-before-${snapshot.id}`,
  };

  res.json(preview);
});

// Restore Project Snapshot (Atomic with automatic safety backup)
app.post('/api/projects/:id/snapshots/:snapshotId/restore', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) return res.status(404).json({ error: 'پروژه یافت نشد.' });

  const snapshot = db.snapshots.find(
    (s) => s.id === req.params.snapshotId && s.project_id === project.id
  );
  if (!snapshot) return res.status(404).json({ error: 'نقطه بازیابی یافت نشد.' });

  // 1. Create immediate safety backup before mutating
  const currentChars = db.characters.filter((c) => c.project_id === project.id);
  const currentScns = db.scenes.filter((s) => s.project_id === project.id);
  const currentScnIds = new Set(currentScns.map((s) => s.id));
  const currentLns = db.lines.filter((l) => currentScnIds.has(l.scene_id));
  const currentShts = db.shots.filter((s) => s.project_id === project.id);

  const safetyBackup: ProjectSnapshot = {
    id: `safety-${generateUUID()}`,
    project_id: project.id,
    label: `پشتیبان خودکار پیش از بازیابی ${snapshot.label}`,
    description: `ایجادشده در ${new Date().toLocaleString('fa-IR')}`,
    created_at: new Date().toISOString(),
    author: 'سیستم حفاظت خودکار',
    entities_summary: {
      scenes_count: currentScns.length,
      characters_count: currentChars.length,
      lines_count: currentLns.length,
      shots_count: currentShts.length,
      audio_assets_count: new Set(currentLns.map((l) => l.audio_asset_id).filter(Boolean)).size,
    },
    snapshot_data: {
      project: JSON.parse(JSON.stringify(project)),
      characters: JSON.parse(JSON.stringify(currentChars)),
      scenes: JSON.parse(JSON.stringify(currentScns)),
      lines: JSON.parse(JSON.stringify(currentLns)),
      shots: JSON.parse(JSON.stringify(currentShts)),
    },
  };
  db.snapshots.unshift(safetyBackup);

  // 2. Clear current project entities
  db.lines = db.lines.filter((l) => !currentScnIds.has(l.scene_id));
  db.scenes = db.scenes.filter((s) => s.project_id !== project.id);
  db.characters = db.characters.filter((c) => c.project_id !== project.id);
  db.shots = db.shots.filter((s) => s.project_id !== project.id);

  // 3. Restore snapshot data
  const restoredChars = JSON.parse(JSON.stringify(snapshot.snapshot_data.characters));
  const restoredScns = JSON.parse(JSON.stringify(snapshot.snapshot_data.scenes));
  const restoredLines = JSON.parse(JSON.stringify(snapshot.snapshot_data.lines));
  const restoredShots = JSON.parse(JSON.stringify(snapshot.snapshot_data.shots));

  // Check and flag any missing physical audio files honestly without fabricating
  for (const line of restoredLines) {
    if (line.audio_asset_id) {
      const p = audioStorage.getAudioPath(line.audio_asset_id);
      if (!p || !fs.existsSync(p)) {
        line.audio_status = 'failed';
        line.audio_error = 'فایل صوتی در حافظه موجود نیست (بازیابی‌شده بدون باینری)';
      }
    }
  }

  db.characters.push(...restoredChars);
  db.scenes.push(...restoredScns);
  db.lines.push(...restoredLines);
  db.shots.push(...restoredShots);

  project.updated_at = new Date().toISOString();
  storage.save();

  res.json({
    success: true,
    message: `پروژه با موفقیت به نقطه بازیابی «${snapshot.label}» بازگردانده شد. یک نسخه پشتیبان ایمنی نیز ذخیره شد.`,
    safety_backup_id: safetyBackup.id,
    restored_summary: snapshot.entities_summary,
  });
});

// Cache map for non-mutating preview proposals
const sceneDurationPreviewCache = new Map<string, any>();

// ================= FEATURE: SCENE DURATION CONTROLLER ENDPOINTS =================

// POST /api/scenes/:id/duration/preview (Non-mutating)
app.post('/api/scenes/:id/duration/preview', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const {
    requested_target_duration_ms,
    mode = 'smart_pause_reflow',
    reflow_unlocked_shots = true,
    locked_line_ids = [],
  } = req.body;

  if (typeof requested_target_duration_ms !== 'number' || requested_target_duration_ms <= 0) {
    return res.status(400).json({
      error: 'invalid_duration',
      message: 'طول زمان درخواستی صحنه باید عددی مثبت بر حسب میلی‌ثانیه باشد.',
    });
  }

  const lines = db.lines.filter((l) => l.scene_id === scene.id);
  const characters = db.characters.filter((c) => c.project_id === scene.project_id);
  const shots = (db.shots || []).filter((s) => s.scene_id === scene.id);

  const proposal = SceneDurationControllerService.calculateDurationAdjustment({
    scene,
    lines,
    characters,
    shots,
    requestedTargetDurationMs: Math.round(requested_target_duration_ms),
    mode,
    reflowUnlockedShots: reflow_unlocked_shots,
    lockedLineIds: Array.isArray(locked_line_ids) ? locked_line_ids : [],
    getAudioPath: (assetId) => audioStorage.getAudioPath(assetId),
  });

  // Store in cache for atomic commit validation
  sceneDurationPreviewCache.set(proposal.preview_id, proposal);

  res.json(proposal);
});

// POST /api/scenes/:id/duration/commit (Atomic commit with optimistic concurrency protection)
app.post('/api/scenes/:id/duration/commit', async (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const {
    preview_id,
    expected_timeline_revision,
    requested_target_duration_ms,
    mode = 'smart_pause_reflow',
    reflow_unlocked_shots = true,
    locked_line_ids = [],
    user_confirmed,
  } = req.body;

  if (user_confirmed !== true) {
    return res.status(400).json({
      error: 'confirmation_required',
      message: 'تأیید صریح کاربر برای اعمال تغییرات زمان‌بندی صحنه الزامی است.',
    });
  }

  const sceneLines = db.lines.filter((l) => l.scene_id === scene.id);
  const characters = db.characters.filter((c) => c.project_id === scene.project_id);
  const sceneShots = (db.shots || []).filter((s) => s.scene_id === scene.id);

  // 1. Optimistic Concurrency Control Check
  const currentMaxRevision = sceneLines.reduce((max, l) => Math.max(max, l.revision || 1), 1);
  if (
    typeof expected_timeline_revision === 'number' &&
    expected_timeline_revision > 0 &&
    expected_timeline_revision !== currentMaxRevision
  ) {
    return res.status(409).json({
      error: 'stale_revision_conflict',
      message: `تعارض در نسخه همزمانی تایم‌لاین: داده‌های صحنه همزمان تغییر یافته‌اند (نسخه فعلی: ${currentMaxRevision}، نسخه مورد انتظار شما: ${expected_timeline_revision}). لطفاً پیش‌نمایش را مجدداً بارگذاری کنید.`,
      current_timeline_revision: currentMaxRevision,
      expected_timeline_revision,
    });
  }

  // 2. Compute or retrieve proposal
  let proposal = preview_id ? sceneDurationPreviewCache.get(preview_id) : null;
  if (!proposal || proposal.scene_id !== scene.id) {
    proposal = SceneDurationControllerService.calculateDurationAdjustment({
      scene,
      lines: sceneLines,
      characters,
      shots: sceneShots,
      requestedTargetDurationMs: Math.round(requested_target_duration_ms),
      mode,
      reflowUnlockedShots: reflow_unlocked_shots,
      lockedLineIds: Array.isArray(locked_line_ids) ? locked_line_ids : [],
      getAudioPath: (assetId) => audioStorage.getAudioPath(assetId),
    });
  }

  // 3. Verify no fatal conflicts
  const fatalConflicts = proposal.conflicts.filter((c: any) => c.severity === 'error');
  if (fatalConflicts.length > 0) {
    return res.status(422).json({
      error: 'timing_conflict_unresolvable',
      message: 'اعمال زمان‌بندی به دلیل تعارضات غیرقابل حل متوقف شد.',
      conflicts: fatalConflicts,
    });
  }

  // 4. Mode C: Real Audio Time-Stretching (FFmpeg signal processing)
  let timeStretchedAudioCount = 0;
  const newAudioAssets: Array<{ lineId: string; oldAssetId: string; newAssetId: string; newDurationMs: number }> = [];

  if (mode === 'audio_time_stretch') {
    const audioDir = path.join(DATA_DIR, 'audio');
    for (const clipProposal of proposal.clips) {
      if (clipProposal.requires_time_stretch && clipProposal.has_real_audio && clipProposal.original_audio_asset_id) {
        const inputPath = audioStorage.getAudioPath(clipProposal.original_audio_asset_id);
        if (inputPath && fs.existsSync(inputPath)) {
          const newAssetId = `stretch_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          let stretchResult;
          try { stretchResult = await AudioProcessingService.timeStretchAudio(
            inputPath,
            newAssetId,
            audioDir,
            db.lines.find(l => l.id === clipProposal.line_id)?.audio_duration_ms || clipProposal.original_duration_ms,
            clipProposal.proposed_duration_ms
          ); } catch { return res.status(422).json({ error: 'audio_stretch_failed', message: 'نسبت کشش صوت خارج از محدوده مجاز است.' }); }
          if (!stretchResult.success) return res.status(422).json({ error: 'audio_stretch_failed', message: 'پردازش صوت ناموفق بود.' });

          if (stretchResult.success) {
            newAudioAssets.push({
              lineId: clipProposal.line_id,
              oldAssetId: clipProposal.original_audio_asset_id,
              newAssetId,
              newDurationMs: stretchResult.actualDurationMs,
            });
            timeStretchedAudioCount++;
          }
        }
      }
    }
  }

  // 5. ATOMIC COMMIT PASS
  const now = new Date().toISOString();
  const lineMap = new Map<string, Line>();
  sceneLines.forEach((l) => lineMap.set(l.id, l));

  // Update Line timings & assets
  for (const c of proposal.clips) {
    const line = lineMap.get(c.line_id);
    if (line) {
      line.start_ms = c.proposed_start_ms;
      line.end_ms = c.proposed_end_ms;
      line.pause_before_ms = c.proposed_pause_before_ms;
      line.pause_after_ms = c.proposed_pause_after_ms;

      const stretched = newAudioAssets.find((sa) => sa.lineId === line.id);
      if (stretched) {
        line.audio_asset_id = stretched.newAssetId;
        line.audio_duration_ms = stretched.newDurationMs;
        line.end_ms = (line.start_ms ?? c.proposed_start_ms) + stretched.newDurationMs;
        line.timing_source = 'audio_time_stretched';
      } else if (line.audio_status !== 'ready') {
        line.timing_is_estimated = true;
        line.timing_source = `duration_controller_${mode}`;
      }

      line.revision = (line.revision || 1) + 1;
      line.updated_at = now;
    }
  }

  // Update Scene target_duration_ms
  const previousDuration = scene.target_duration_ms || proposal.original_duration_ms;
  scene.target_duration_ms = proposal.achievable_duration_ms;
  scene.updated_at = now;

  // Update Shot boundaries if reflowed
  let updatedShotsCount = 0;
  if (proposal.shots && proposal.shots.length > 0) {
    const shotMap = new Map<string, any>();
    sceneShots.forEach((s) => shotMap.set(s.id, s));

    for (const sp of proposal.shots) {
      const shot = shotMap.get(sp.shot_id);
      if (shot) {
        shot.start_ms = sp.proposed_start_ms;
        shot.duration_ms = sp.proposed_duration_ms;
        shot.end_ms = sp.proposed_end_ms;
        shot.revision = (shot.revision || 1) + 1;
        shot.updated_at = now;
        updatedShotsCount++;
      }
    }
  }

  // Save atomic database state
  storage.save();

  // Clear preview cache
  if (preview_id) {
    sceneDurationPreviewCache.delete(preview_id);
  }

  // Re-compile scene timeline
  const updatedTimeline = TimelineService.compileSceneTimeline(
    scene,
    db.lines.filter((l) => l.scene_id === scene.id),
    characters,
    (assetId) => audioStorage.getAudioPath(assetId)
  );

  const responsePayload = {
    success: true,
    message: `زمان کل صحنه با موفقیت به ${(proposal.achievable_duration_ms / 1000).toFixed(2)} ثانیه تنظیم شد.`,
    scene_id: scene.id,
    new_timeline_revision: currentMaxRevision + 1,
    previous_duration_ms: previousDuration,
    achieved_duration_ms: proposal.achievable_duration_ms,
    mode_applied: mode,
    updated_clips_count: proposal.clips.length,
    updated_shots_count: updatedShotsCount,
    time_stretched_audio_count: timeStretchedAudioCount,
    timeline: updatedTimeline,
    subtitles_sync_status: 'synchronized',
    manifest_sync_status: 'synchronized',
    derived_exports_status: 'marked_for_regeneration',
    committed_at: now,
  };

  res.json(responsePayload);
});

// Scene Subtitles (SRT or WebVTT)
app.get('/api/scenes/:id/subtitles', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const lines = db.lines.filter((l) => l.scene_id === scene.id);
  const characters = db.characters.filter((c) => c.project_id === scene.project_id);
  const format = req.query.format === 'vtt' ? 'vtt' : 'srt';

  const subtitleContent = TimelineService.generateSubtitles(lines, characters, format);

  res.setHeader('Content-Type', format === 'vtt' ? 'text/vtt; charset=utf-8' : 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="scene-${scene.ord + 1}.${format}"`);
  res.send(subtitleContent);
});

// Project-wide Subtitles (SRT or WebVTT)
app.get('/api/projects/:id/subtitles', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه مورد نظر یافت نشد.' });
  }

  const scenes = db.scenes.filter((s) => s.project_id === project.id).sort((a, b) => a.ord - b.ord);
  const characters = db.characters.filter((c) => c.project_id === project.id);
  const format = req.query.format === 'vtt' ? 'vtt' : 'srt';

  // Generate cumulative sequence across scenes
  const allLines: Line[] = [];
  let cumulativeOffsetMs = 0;

  for (const scene of scenes) {
    const sceneLines = db.lines.filter((l) => l.scene_id === scene.id).sort((a, b) => a.ord - b.ord);
    const pos = TimelineService.computeSequentialPositions(sceneLines);
    let sceneMaxMs = 0;

    for (const l of sceneLines) {
      const p = pos.find((item) => item.line_id === l.id);
      const start = (l.start_ms ?? p?.start_ms ?? 0) + cumulativeOffsetMs;
      const duration = (l.audio_duration_ms || (l.end_ms && l.start_ms ? l.end_ms - l.start_ms : 3000));
      const end = start + duration;
      if (end - cumulativeOffsetMs > sceneMaxMs) sceneMaxMs = end - cumulativeOffsetMs;

      allLines.push({
        ...l,
        start_ms: start,
        end_ms: end,
      });
    }

    cumulativeOffsetMs += Math.max(sceneMaxMs, scene.target_duration_ms || 0) + 1000; // 1s inter-scene gap
  }

  const subtitleContent = TimelineService.generateSubtitles(allLines, characters, format);

  res.setHeader('Content-Type', format === 'vtt' ? 'text/vtt; charset=utf-8' : 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="project-${project.id.slice(0, 8)}.${format}"`);
  res.send(subtitleContent);
});

// Scene AI Video Shot Audio Manifest
app.get('/api/scenes/:id/audio-manifest', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const project = db.projects.find((p) => p.id === scene.project_id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه مربوطه یافت نشد.' });
  }

  const lines = db.lines.filter((l) => l.scene_id === scene.id);
  const characters = db.characters.filter((c) => c.project_id === scene.project_id);
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  const manifest = TimelineService.buildSceneAudioManifest(project, scene, lines, characters, baseUrl);
  res.json(manifest);
});

// Project Audio Manifest
app.get('/api/projects/:id/audio-manifest', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه مورد نظر یافت نشد.' });
  }

  const scenes = db.scenes.filter((s) => s.project_id === project.id);
  const lines = db.lines.filter((l) => scenes.some((s) => s.id === l.scene_id));
  const characters = db.characters.filter((c) => c.project_id === project.id);
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  const manifest = TimelineService.buildProjectAudioManifest(project, scenes, lines, characters, baseUrl);
  res.json(manifest);
});

// Complete Production Package (JSON Bundle)
app.get('/api/projects/:id/production-package', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه مورد نظر یافت نشد.' });
  }

  const scenes = db.scenes.filter((s) => s.project_id === project.id).sort((a, b) => a.ord - b.ord);
  const lines = db.lines.filter((l) => scenes.some((s) => s.id === l.scene_id));
  const characters = db.characters.filter((c) => c.project_id === project.id);
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  const audioManifest = TimelineService.buildProjectAudioManifest(project, scenes, lines, characters, baseUrl);
  const srtSubtitles = TimelineService.generateSubtitles(lines, characters, 'srt');
  const vttSubtitles = TimelineService.generateSubtitles(lines, characters, 'vtt');

  const productionPackage = {
    package_version: '1.0',
    generated_at: new Date().toISOString(),
    project: {
      id: project.id,
      title: project.title,
      language: project.language,
      style: project.style,
      total_scenes: scenes.length,
      total_characters: characters.length,
      total_lines: lines.length,
    },
    audio_manifest: audioManifest,
    subtitles: {
      srt: srtSubtitles,
      vtt: vttSubtitles,
    },
    download_endpoints: {
      audio_manifest_json: `/api/projects/${project.id}/audio-manifest`,
      subtitles_srt: `/api/projects/${project.id}/subtitles?format=srt`,
      subtitles_vtt: `/api/projects/${project.id}/subtitles?format=vtt`,
      canonical_export: `/api/projects/${project.id}/export`,
      prompt_pack: `/api/projects/${project.id}/prompt-pack`,
    },
  };

  res.json(productionPackage);
});

// ================= PHASE 3C: AI SHOT DIRECTOR & STORYBOARD =================

// Get all shots for a scene with continuity analysis
app.get('/api/scenes/:id/shots', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const shots = db.shots
    .filter((s) => s.scene_id === scene.id)
    .sort((a, b) => a.sequence_order - b.sequence_order);

  const lines = db.lines.filter((l) => l.scene_id === scene.id);
  const characters = db.characters.filter((c) => c.project_id === scene.project_id);

  const totalShotsDurationMs = shots.reduce((acc, s) => acc + s.duration_ms, 0);
  const { warnings, dialogueCoverage } = ShotDirectorService.analyzeContinuity(
    scene,
    shots,
    lines,
    characters
  );

  res.json({
    scene_id: scene.id,
    scene_title: scene.title,
    target_duration_ms: scene.target_duration_ms,
    total_shots_duration_ms: totalShotsDurationMs,
    shots,
    continuity_warnings: warnings,
    dialogue_coverage: dialogueCoverage,
  });
});

app.get('/api/projects/:id/prompt-pack', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ error: 'project_not_found' });
  const chars = db.characters.filter(c => c.project_id === project.id);
  const shots: PromptPackShot[] = [];
  for (const scene of db.scenes.filter(s => s.project_id === project.id)) {
    const stored = db.shots.filter(s => s.scene_id === scene.id).sort((a,b) => a.sequence_order-b.sequence_order);
    const lines = db.lines.filter(l => l.scene_id === scene.id);
    const entries = stored.length ? stored.map(s => ({ shot: s, line: lines.find(l => s.dialogue_line_ids?.includes(l.id)) })) : lines.map(l => ({ shot: null, line: l }));
    for (const {shot, line} of entries) {
      const speaker = chars.find(c => c.id === line?.character_id || (!line && shot?.character_ids?.includes(c.id)));
      const visual = shot?.visual_prompt_en || shot?.description || `Dialogue scene at ${scene.location || scene.title}.`;
      const continuity = shot?.continuity_notes || speaker?.appearance_notes || 'Maintain character appearance and setting.';
      const negative = shot?.negative_constraints || 'blurry, distorted, watermark, extra limbs';
      const text = line?.text || shot?.dialogue_fa || '';
      const prompt = `${visual} Speaker: ${speaker?.name || 'character'}. Persian dialogue: ${text}. Continuity: ${continuity}`;
      shots.push({ shot_index: shots.length + 1, character_id: speaker?.id || '', scene_title: scene.title, scene_description: scene.description || '', shot_description: shot?.description || visual, location: scene.location || '', speaker_name: speaker?.name || '', spoken_text: text, emotion: line?.emotion || 'neutral', delivery: line?.delivery || 'natural', timing: { start_ms: shot?.start_ms ?? line?.start_ms ?? null, end_ms: shot?.end_ms ?? line?.end_ms ?? null, estimated_duration_sec: (shot?.duration_ms || line?.audio_duration_ms || 3000)/1000 }, visual_prompt: visual, continuity_notes: continuity, negative_constraints: negative, target_engines: { veo: `[Veo] ${prompt}`, flow: `[Flow] ${prompt}`, general_ai_video: prompt } });
    }
  }
  const pack: ProjectPromptPack = { project_id: project.id, project_title: project.title, language: project.language, style: project.style, generated_at: new Date().toISOString(), shots_count: shots.length, shots, disclaimer: 'این خروجی شامل پرامپت متنی است.' };
  return res.json(pack);
});

app.get('/api/projects/:id/prompt-pack/text', async (req, res) => {
  const response = await fetch(`http://127.0.0.1:${PORT}/api/projects/${encodeURIComponent(req.params.id)}/prompt-pack`);
  if (!response.ok) return res.status(response.status).end();
  const pack = await response.json() as ProjectPromptPack;
  return res.type('text/plain').send(pack.shots.map(s => `# ${s.shot_index} ${s.scene_title}\n${s.target_engines.veo}\n${s.target_engines.flow}`).join('\n\n'));
});

app.get('/api/shots/:id/video-prompt', (req, res) => {
  const db = storage.getDb();
  const shot = db.shots.find(s => s.id === req.params.id);
  const provider = String(req.query.provider || 'veo');
  if (!shot) return res.status(404).json({ error: 'shot_not_found' });
  if (provider !== 'veo' && provider !== 'flow' && provider !== 'generic') return res.status(400).json({ error: 'invalid_provider' });
  return res.json(ShotDirectorService.adaptVideoPrompt(shot, db.characters.filter(c => c.project_id === shot.project_id), provider));
});

app.post('/api/scenes/:id/generate-dialogue', async (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find(s => s.id === req.params.id);
  if (!scene) return res.status(404).json({ error: 'scene_not_found' });
  const chars = db.characters.filter(c => c.project_id === scene.project_id);
  if (!chars.length) return res.status(400).json({ error: 'no_characters' });
  const key = process.env.GEMINI_API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY') return res.status(503).json({ error: 'gemini_key_missing' });
  let model = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
  const count = Math.max(1, Math.min(20, Number(req.body?.line_count) || 4));
  try {
    const contents = JSON.stringify({ task: 'Generate Persian dialogue. Return JSON object with proposals containing character_id, character_name, text, emotion, delivery and rationale. Use only provided character IDs.', count, scene: { title: scene.title, description: scene.description }, characters: chars.map(c=>({id:c.id,name:c.name,style:c.speaking_style})), prompt: String(req.body?.prompt || '').slice(0,8000), tone: String(req.body?.tone || '').slice(0,2000), constraints: String(req.body?.prohibited_constraints || '').slice(0,2000) });
    const request = (name:string) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ contents: [{parts:[{text:contents}]}], generationConfig: { responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } } }), signal: AbortSignal.timeout(45000) });
    let response: Response;
    try { response = await request(model); }
    catch (error) {
      model = model === 'gemini-3.5-flash' ? 'gemini-3.1-flash-lite' : 'gemini-3.5-flash'; response = await request(model);
    }
    if ([404,429,503].includes(response.status) && model !== 'gemini-3.5-flash') { model = 'gemini-3.5-flash'; response = await request(model); }
    if (!response.ok) { console.warn('Dialogue model HTTP status', model, response.status); throw new Error('model_unavailable'); }
    const result:any = await response.json();
    const parsed = JSON.parse(result.candidates?.[0]?.content?.parts?.filter((p:any)=>!p.thought).map((p:any)=>p.text || '').join('') || '{}');
    if (!Array.isArray(parsed.proposals)) throw new Error('invalid_response');
    const proposals = parsed.proposals.filter((p:any) => chars.some(c=>c.id === p.character_id) && typeof p.text === 'string').slice(0,count).map((p:any)=>({...p, character_name: chars.find(c=>c.id === p.character_id)!.name}));
    return res.json({ success: true, scene_id: scene.id, proposals, model_used: model, notes: 'پیشنهادها پیش از ثبت نیاز به تأیید دارند.' });
  } catch (error) { console.warn('Dialogue generation failed', error instanceof Error ? error.name : 'unknown'); return res.status(502).json({ error: 'gemini_generation_failed', message: 'دریافت پیشنهاد از Gemini ناموفق بود. کلید و اتصال را بررسی کنید.' }); }
});

app.post('/api/scenes/:id/shots/ai-preview', async (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find(s => s.id === req.params.id);
  const project = db.projects.find(p => p.id === scene?.project_id);
  if (!scene || !project) return res.status(404).json({ error: 'scene_not_found' });
  const chars = db.characters.filter(c => c.project_id === project.id);
  const lines = db.lines.filter(l => l.scene_id === scene.id);
  return res.json(ShotDirectorService.generateHeuristicShotProposal(project, scene, lines, chars));
});

// Create a manual shot in scene
app.post('/api/scenes/:id/shots', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const project = db.projects.find((p) => p.id === scene.project_id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه مربوطه یافت نشد.' });
  }

  const characters = db.characters.filter((c) => c.project_id === project.id);
  const lines = db.lines.filter((l) => l.scene_id === scene.id);

  const body = req.body || {};
  const validation = ShotDirectorService.validateShotReferences(body, scene, characters, lines);
  if (!validation.valid) {
    return res.status(400).json({
      error: 'validation_failed',
      message: 'اعتبارسنجی مشخصات شات ناموفق بود.',
      details: validation.errors,
    });
  }

  const existingShots = db.shots
    .filter((s) => s.scene_id === scene.id)
    .sort((a, b) => a.sequence_order - b.sequence_order);

  const nextSeq = typeof body.sequence_order === 'number' ? body.sequence_order : existingShots.length;

  // Calculate start_ms and end_ms
  let startMs = typeof body.start_ms === 'number' ? body.start_ms : 0;
  if (typeof body.start_ms !== 'number' && existingShots.length > 0) {
    startMs = existingShots[existingShots.length - 1].end_ms;
  }
  const durationMs = Math.max(500, Number(body.duration_ms) || 3000);
  const endMs = typeof body.end_ms === 'number' ? body.end_ms : startMs + durationMs;

  const now = new Date().toISOString();
  const newShot: Shot = {
    id: generateUUID(),
    project_id: project.id,
    scene_id: scene.id,
    sequence_order: nextSeq,
    title: (body.title || `پلان #${nextSeq + 1}`).trim(),
    description: (body.description || '').trim(),
    duration_ms: durationMs,
    start_ms: startMs,
    end_ms: endMs,
    character_ids: Array.isArray(body.character_ids) ? body.character_ids : [],
    dialogue_line_ids: Array.isArray(body.dialogue_line_ids) ? body.dialogue_line_ids : [],
    audio_asset_ids: Array.isArray(body.audio_asset_ids) ? body.audio_asset_ids : [],
    camera_shot_type: body.camera_shot_type || 'medium',
    camera_angle: body.camera_angle || 'eye_level',
    camera_movement: body.camera_movement || 'static',
    lens_description: body.lens_description || '35mm prime lens',
    subject_action: body.subject_action || '',
    facial_expression: body.facial_expression || '',
    body_language: body.body_language || '',
    lighting: body.lighting || 'Cinematic studio lighting',
    environment: body.environment || scene.location || '',
    visual_style: body.visual_style || project.style || 'Cinematic animation',
    image_reference_ids: Array.isArray(body.image_reference_ids) ? body.image_reference_ids : [],
    first_frame_reference_id: body.first_frame_reference_id || null,
    last_frame_reference_id: body.last_frame_reference_id || null,
    continuity_notes: body.continuity_notes || '',
    visual_prompt_en: body.visual_prompt_en || '',
    dialogue_fa: body.dialogue_fa || '',
    negative_constraints: body.negative_constraints || 'blurry, low quality, distorted, extra limbs',
    target_video_provider: body.target_video_provider || 'veo',
    target_aspect_ratio: body.target_aspect_ratio || '16:9',
    target_resolution: body.target_resolution || '1080p',
    approval_status: body.approval_status || 'draft',
    revision: 1,
    created_at: now,
    updated_at: now,
  };

  db.shots.push(newShot);
  storage.save();

  res.status(201).json(newShot);
});

// Update / Patch shot with optimistic concurrency
app.patch('/api/shots/:id', (req, res) => {
  const db = storage.getDb();
  const shot = db.shots.find((s) => s.id === req.params.id);
  if (!shot) {
    return res.status(404).json({ error: 'پلان مورد نظر یافت نشد.' });
  }

  const scene = db.scenes.find((s) => s.id === shot.scene_id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مربوط به پلان یافت نشد.' });
  }

  const project = db.projects.find((p) => p.id === shot.project_id);
  const characters = project ? db.characters.filter((c) => c.project_id === project.id) : [];
  const lines = db.lines.filter((l) => l.scene_id === scene.id);

  const { expected_revision, ...updates } = req.body;

  // Optimistic Concurrency Control
  if (typeof expected_revision === 'number' && shot.revision !== expected_revision) {
    return res.status(409).json({
      error: 'stale_revision_conflict',
      message: `تعارض در نسخه: پلان «${shot.title}» توسط عملیات دیگری تغییر یافته است (نسخه فعلی: ${shot.revision}، نسخه ارسالی شما: ${expected_revision}).`,
      current_revision: shot.revision,
    });
  }

  // Partial validation
  const mergedCandidate = { ...shot, ...updates };
  const validation = ShotDirectorService.validateShotReferences(mergedCandidate, scene, characters, lines);
  if (!validation.valid) {
    return res.status(400).json({
      error: 'validation_failed',
      message: 'اعتبارسنجی تغییرات پلان ناموفق بود.',
      details: validation.errors,
    });
  }

  // Apply updates
  Object.assign(shot, updates);
  shot.revision += 1;
  shot.updated_at = new Date().toISOString();

  storage.save();
  res.json(shot);
});

// Delete shot
app.delete('/api/shots/:id', (req, res) => {
  const db = storage.getDb();
  const idx = db.shots.findIndex((s) => s.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'پلان مورد نظر یافت نشد.' });
  }

  const deletedShot = db.shots[idx];
  db.shots.splice(idx, 1);

  // Re-sequence remaining shots for the scene
  const remainingShots = db.shots
    .filter((s) => s.scene_id === deletedShot.scene_id)
    .sort((a, b) => a.sequence_order - b.sequence_order);

  remainingShots.forEach((s, orderIdx) => {
    s.sequence_order = orderIdx;
  });

  storage.save();
  res.json({ success: true, message: 'پلان با موفقیت حذف شد.' });
});

// AI Shot Preview (Non-mutating AI proposal)

// Commit AI Shot Proposal / Batch Commit (Atomic with rollback safety)
app.post('/api/scenes/:id/shots/commit', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const project = db.projects.find((p) => p.id === scene.project_id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const characters = db.characters.filter((c) => c.project_id === project.id);
  const lines = db.lines.filter((l) => l.scene_id === scene.id);

  const { shots = [], replace_existing = false } = req.body;
  if (!Array.isArray(shots) || shots.length === 0) {
    return res.status(400).json({ error: 'لیست پلان‌ها برای ذخیره خالی است.' });
  }

  // Snapshot database for atomic rollback on failure
  const dbSnapshot = JSON.parse(JSON.stringify(db));

  try {
    if (replace_existing) {
      db.shots = db.shots.filter((s) => s.scene_id !== scene.id);
    }

    const now = new Date().toISOString();
    let currentCursorMs = 0;
    if (!replace_existing) {
      const existing = db.shots.filter((s) => s.scene_id === scene.id);
      if (existing.length > 0) {
        currentCursorMs = Math.max(...existing.map((s) => s.end_ms));
      }
    }

    const startSeq = replace_existing ? 0 : db.shots.filter((s) => s.scene_id === scene.id).length;
    const committedShots: Shot[] = [];

    shots.forEach((shotData: any, idx: number) => {
      const validation = ShotDirectorService.validateShotReferences(shotData, scene, characters, lines);
      if (!validation.valid) {
        throw new Error(`اعتبارسنجی پلان #${idx + 1} ناموفق بود: ${validation.errors.join(', ')}`);
      }

      const durationMs = Math.max(500, Number(shotData.duration_ms) || 3000);
      const startMs = typeof shotData.start_ms === 'number' ? shotData.start_ms : currentCursorMs;
      const endMs = startMs + durationMs;
      currentCursorMs = endMs;

      const newShot: Shot = {
        id: generateUUID(),
        project_id: project.id,
        scene_id: scene.id,
        sequence_order: startSeq + idx,
        title: (shotData.title || `پلان #${startSeq + idx + 1}`).trim(),
        description: (shotData.description || '').trim(),
        duration_ms: durationMs,
        start_ms: startMs,
        end_ms: endMs,
        character_ids: Array.isArray(shotData.character_ids) ? shotData.character_ids : [],
        dialogue_line_ids: Array.isArray(shotData.dialogue_line_ids) ? shotData.dialogue_line_ids : [],
        audio_asset_ids: Array.isArray(shotData.audio_asset_ids) ? shotData.audio_asset_ids : [],
        camera_shot_type: shotData.camera_shot_type || 'medium',
        camera_angle: shotData.camera_angle || 'eye_level',
        camera_movement: shotData.camera_movement || 'static',
        lens_description: shotData.lens_description || '35mm prime lens',
        subject_action: shotData.subject_action || '',
        facial_expression: shotData.facial_expression || '',
        body_language: shotData.body_language || '',
        lighting: shotData.lighting || 'Cinematic Lighting',
        environment: shotData.environment || scene.location || '',
        visual_style: shotData.visual_style || project.style || 'Cinematic animation',
        image_reference_ids: Array.isArray(shotData.image_reference_ids) ? shotData.image_reference_ids : [],
        first_frame_reference_id: shotData.first_frame_reference_id || null,
        last_frame_reference_id: shotData.last_frame_reference_id || null,
        continuity_notes: shotData.continuity_notes || '',
        visual_prompt_en: shotData.visual_prompt_en || '',
        dialogue_fa: shotData.dialogue_fa || '',
        negative_constraints: shotData.negative_constraints || 'blurry, low quality, distorted, extra limbs',
        target_video_provider: shotData.target_video_provider || 'veo',
        target_aspect_ratio: shotData.target_aspect_ratio || '16:9',
        target_resolution: shotData.target_resolution || '1080p',
        approval_status: 'approved',
        revision: 1,
        created_at: now,
        updated_at: now,
      };

      db.shots.push(newShot);
      committedShots.push(newShot);
    });

    storage.save();
    res.status(201).json({
      success: true,
      message: `${committedShots.length} پلان با موفقیت ذخیره و تأیید شد.`,
      shots: committedShots,
    });
  } catch (err: any) {
    // Rollback snapshot on transaction failure
    Object.assign(db, dbSnapshot);
    storage.save();
    res.status(400).json({
      error: 'commit_failed',
      message: err.message || 'خطا در ثبت و ذخیره پلان‌ها، بازگردانی به وضعیت قبلی انجام شد.',
      rolled_back: true,
    });
  }
});

// Reorder shots in scene
app.post('/api/scenes/:id/shots/reorder', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const { shot_ids } = req.body;
  if (!Array.isArray(shot_ids)) {
    return res.status(400).json({ error: 'لیست شناسه‌های پلان الزامی است.' });
  }

  const sceneShots = db.shots.filter((s) => s.scene_id === scene.id);
  let cursorMs = 0;

  shot_ids.forEach((id: string, index: number) => {
    const s = sceneShots.find((item) => item.id === id);
    if (s) {
      s.sequence_order = index;
      s.start_ms = cursorMs;
      s.end_ms = cursorMs + s.duration_ms;
      cursorMs = s.end_ms;
      s.revision += 1;
      s.updated_at = new Date().toISOString();
    }
  });

  storage.save();
  const updatedShots = sceneShots.sort((a, b) => a.sequence_order - b.sequence_order);
  res.json({ success: true, shots: updatedShots });
});

// Duplicate shot
app.post('/api/shots/:id/duplicate', (req, res) => {
  const db = storage.getDb();
  const shot = db.shots.find((s) => s.id === req.params.id);
  if (!shot) {
    return res.status(404).json({ error: 'پلان مورد نظر یافت نشد.' });
  }

  const now = new Date().toISOString();
  const duplicated: Shot = {
    ...JSON.parse(JSON.stringify(shot)),
    id: generateUUID(),
    title: `${shot.title} (کپی)`,
    sequence_order: shot.sequence_order + 1,
    start_ms: shot.end_ms,
    end_ms: shot.end_ms + shot.duration_ms,
    approval_status: 'draft',
    revision: 1,
    created_at: now,
    updated_at: now,
  };

  // Shift following shots sequence_order
  db.shots
    .filter((s) => s.scene_id === shot.scene_id && s.sequence_order > shot.sequence_order)
    .forEach((s) => {
      s.sequence_order += 1;
    });

  db.shots.push(duplicated);
  storage.save();

  res.status(201).json(duplicated);
});

// Split shot into two
app.post('/api/shots/:id/split', (req, res) => {
  const db = storage.getDb();
  const shot = db.shots.find((s) => s.id === req.params.id);
  if (!shot) {
    return res.status(404).json({ error: 'پلان مورد نظر یافت نشد.' });
  }

  const splitAtMs = Number(req.body.split_at_ms) || Math.floor(shot.duration_ms / 2);
  if (splitAtMs <= 300 || splitAtMs >= shot.duration_ms - 300) {
    return res.status(400).json({ error: 'نقطه برش نامعتبر است (حداقل ۳۰۰ میلی‌ثانیه برای هر بخش الزامی است).' });
  }

  const originalDuration = shot.duration_ms;
  const originalEnd = shot.end_ms;
  const now = new Date().toISOString();

  // Part 1
  shot.duration_ms = splitAtMs;
  shot.end_ms = shot.start_ms + splitAtMs;
  shot.revision += 1;
  shot.updated_at = now;

  // Part 2
  const part2: Shot = {
    ...JSON.parse(JSON.stringify(shot)),
    id: generateUUID(),
    title: `${shot.title} (بخش دوم)`,
    sequence_order: shot.sequence_order + 1,
    start_ms: shot.end_ms,
    end_ms: originalEnd,
    duration_ms: originalDuration - splitAtMs,
    approval_status: 'draft',
    revision: 1,
    created_at: now,
    updated_at: now,
  };

  // Shift subsequent shots
  db.shots
    .filter((s) => s.scene_id === shot.scene_id && s.sequence_order > shot.sequence_order)
    .forEach((s) => {
      s.sequence_order += 1;
    });

  db.shots.push(part2);
  storage.save();

  res.json({ success: true, shot1: shot, shot2: part2 });
});

// Provider-adapted video prompt

// Storyboard Export for scene
app.get('/api/scenes/:id/storyboard-export', (req, res) => {
  const db = storage.getDb();
  const scene = db.scenes.find((s) => s.id === req.params.id);
  if (!scene) {
    return res.status(404).json({ error: 'صحنه مورد نظر یافت نشد.' });
  }

  const project = db.projects.find((p) => p.id === scene.project_id);
  const characters = project ? db.characters.filter((c) => c.project_id === project.id) : [];
  const lines = db.lines.filter((l) => l.scene_id === scene.id);
  const shots = db.shots
    .filter((s) => s.scene_id === scene.id)
    .sort((a, b) => a.sequence_order - b.sequence_order);

  const { warnings, dialogueCoverage } = ShotDirectorService.analyzeContinuity(scene, shots, lines, characters);

  const storyboardExport = {
    export_schema_version: 'dialogue-storyboard/1.0',
    exported_at: new Date().toISOString(),
    project: {
      id: project?.id,
      title: project?.title,
      style: project?.style,
    },
    scene: {
      id: scene.id,
      title: scene.title,
      description: scene.description,
      location: scene.location,
      target_duration_ms: scene.target_duration_ms,
    },
    total_shots: shots.length,
    total_duration_ms: shots.reduce((acc, s) => acc + s.duration_ms, 0),
    continuity_warnings: warnings,
    dialogue_coverage: dialogueCoverage,
    shots: shots.map((shot) => ({
      ...shot,
      video_prompt_veo: ShotDirectorService.adaptVideoPrompt(shot, characters, 'veo'),
      video_prompt_flow: ShotDirectorService.adaptVideoPrompt(shot, characters, 'flow'),
    })),
  };

  res.json(storyboardExport);
});

// Complete Shot Plan Export for Project (conforming to dialogue-shot-plan/1.0)
app.get('/api/projects/:id/shot-plan-export', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه مورد نظر یافت نشد.' });
  }

  const projectShots = (db.shots || []).filter((s) => s.project_id === project.id);
  const exportData = ShotDirectorService.buildShotPlanExport(project, projectShots);
  res.json(exportData);
});

// ================= EXPORT & PROMPT-PACK ENDPOINTS =================

// Canonical v1.0 JSON Export
app.get('/api/projects/:id/export', (req, res) => {
  const db = storage.getDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'پروژه یافت نشد.' });
  }

  const characters = db.characters.filter((c) => c.project_id === project.id);
  const scenes = db.scenes
    .filter((s) => s.project_id === project.id)
    .sort((a, b) => a.ord - b.ord);

  const exportedScenes = scenes.map((scene) => {
    const dialogues = db.lines
      .filter((l) => l.scene_id === scene.id)
      .sort((a, b) => a.ord - b.ord)
      .map((l) => ({
        id: l.id,
        scene_id: l.scene_id,
        character_id: l.character_id,
        text: l.text,
        emotion: l.emotion,
        delivery: l.delivery,
        ord: l.ord,
        start_ms: l.start_ms,
        end_ms: l.end_ms,
        revision: l.revision,
      }));

    return {
      id: scene.id,
      project_id: scene.project_id,
      title: scene.title,
      description: scene.description,
      ord: scene.ord,
      target_duration_ms: scene.target_duration_ms,
      location: scene.location,
      dialogues,
    };
  });

  const exportPayload: CanonicalExport = {
    schema_version: '1.0',
    project: {
      id: project.id,
      title: project.title,
      language: project.language,
      style: project.style,
      created_at: project.created_at,
      updated_at: project.updated_at,
    },
    characters: characters.map((c) => ({
      id: c.id,
      project_id: c.project_id,
      name: c.name,
      description: c.description,
      accent: c.accent,
      voice_id: c.voice_id,
      appearance_notes: c.appearance_notes,
      speaking_style: c.speaking_style,
      relationships: c.relationships,
      created_at: c.created_at,
    })),
    scenes: exportedScenes,
    video_adapter: {
      target: 'generic-ai-video',
      status: 'prompt-pack-only',
      notes: 'No native video generation is integrated. Deterministic prompt pack export ready.',
    },
  };

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.json(exportPayload);
});

// Deterministic Scene/Shot Prompt-Pack (JSON)



// Human-readable Prompt-Pack (Markdown / Text)

// ================= PHASE 3A.5: EXTERNAL STORY & DIALOGUE IMPORT =================

// Downloadable JSON Sample Template
app.get('/api/import/dialogue/template', (req, res) => {
  const sampleFilePath = path.join(__dirname, 'sample-story.dialogue.json');
  if (!fs.existsSync(sampleFilePath)) {
    return res.status(404).json({ error: 'فایل الگوی نمونه یافت نشد.' });
  }
  const content = fs.readFileSync(sampleFilePath, 'utf-8');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="sample-story.dialogue.json"');
  res.send(content);
});

// JSON Schema Definition
app.get('/api/import/dialogue/schema', (req, res) => {
  const schemaPath = path.join(__dirname, 'dialogue-import.schema.json');
  if (!fs.existsSync(schemaPath)) {
    return res.status(404).json({ error: 'اسکیمای اعتبارسنجی یافت نشد.' });
  }
  const content = fs.readFileSync(schemaPath, 'utf-8');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.send(content);
});

// Validation & Non-Mutating Preview Endpoint
app.post('/api/import/dialogue/preview', (req, res) => {
  try {
    const payload = req.body?.dialogue_data || req.body;
    const targetProjectId = req.body?.target_project_id;

    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({
        success: false,
        valid: false,
        errors: ['محتوای فایل ارسالی خالی است یا ساختار شیء JSON ندارد.'],
        warnings: [],
      });
    }

    const validation = DialogueImportValidator.validate(payload);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        valid: false,
        errors: validation.errors.map((e) => `${e.field}: ${e.message}`),
        warnings: validation.warnings,
      });
    }

    const db = storage.getDb();
    const dialogueData = payload as DialogueImportFile;

    // Calculate aggregated statistics
    let totalLines = 0;
    let totalEstimatedDurationMs = 0;
    const charLineCounts = new Map<string, number>();

    dialogueData.scenes.forEach((sc) => {
      (sc.dialogues || []).forEach((ln) => {
        totalLines++;
        const plannedMs =
          ln.planned_duration_ms ||
          (ln.timeline_plan?.estimated_end_ms && ln.timeline_plan?.estimated_start_ms
            ? ln.timeline_plan.estimated_end_ms - ln.timeline_plan.estimated_start_ms
            : 3500);
        totalEstimatedDurationMs += plannedMs;
        charLineCounts.set(ln.character_ref, (charLineCounts.get(ln.character_ref) || 0) + 1);
      });
    });

    // Detect candidate character matches in target project or active projects
    let targetChars: Character[] = [];
    if (targetProjectId) {
      targetChars = db.characters.filter((c) => c.project_id === targetProjectId);
    } else if (db.projects.length > 0) {
      targetChars = db.characters.filter((c) => c.project_id === db.projects[0].id);
    }

    const detectedCharacters = dialogueData.characters.map((c) => {
      const cleanExtName = c.name.trim().toLowerCase();
      const match = targetChars.find((tc) => tc.name.trim().toLowerCase() === cleanExtName);
      return {
        external_id: c.external_id,
        name: c.name,
        role: c.role || 'supporting',
        description: c.description || '',
        suggested_voice: c.suggested_voice || 'Charon',
        lines_count: charLineCounts.get(c.external_id) || 0,
        existing_match: match ? { id: match.id, name: match.name } : null,
      };
    });

    // Structure scenes preview
    const scenesPreview = dialogueData.scenes.map((sc) => ({
      scene_number: sc.scene_number,
      title: sc.title,
      location: sc.location,
      lines_count: (sc.dialogues || []).length,
      sample_lines: (sc.dialogues || []).slice(0, 3).map((dl) => {
        const charDef = dialogueData.characters.find((c) => c.external_id === dl.character_ref);
        return {
          line_number: dl.line_number,
          character_ref: dl.character_ref,
          character_name: charDef?.name || dl.character_ref,
          text: dl.text,
          emotion: dl.emotion || 'neutral',
          delivery: dl.delivery || 'natural',
          planned_duration_ms: dl.planned_duration_ms,
        };
      }),
    }));

    // Duplicate detection
    const fingerprint = DialogueImportValidator.calculateFingerprint(dialogueData);
    const isDuplicatePotential = db.projects.some(
      (p) => p.title.trim().toLowerCase() === dialogueData.project.title.trim().toLowerCase()
    );

    const warnings = [...validation.warnings];
    if (isDuplicatePotential) {
      warnings.push(
        `پروژه‌ای با عنوان مشابه «${dialogueData.project.title}» قبلاً در استودیو ایجاد شده است. می‌توانید یک پروژه جدید مجزا بسازید یا داده‌ها را به پروژه جاری الحاق کنید.`
      );
    }

    const previewRes: DialogueImportPreviewResponse = {
      success: true,
      valid: true,
      format: dialogueData.format,
      project_summary: {
        title: dialogueData.project.title,
        logline: dialogueData.project.logline,
        language: dialogueData.project.language || 'fa-IR',
        style: dialogueData.project.style,
        target_audience: dialogueData.project.target_audience,
      },
      metadata: dialogueData.metadata,
      counts: {
        characters_count: dialogueData.characters.length,
        scenes_count: dialogueData.scenes.length,
        lines_count: totalLines,
        total_estimated_duration_sec: Math.round(totalEstimatedDurationMs / 1000),
      },
      detected_characters: detectedCharacters,
      scenes_preview: scenesPreview,
      warnings,
      errors: [],
      fingerprint,
      is_duplicate_potential: isDuplicatePotential,
    };

    res.json(previewRes);
  } catch (err: any) {
    console.error('Import preview error:', err);
    res.status(400).json({
      success: false,
      valid: false,
      errors: [err.message || 'خطا در تحلیل و پیش‌نمایش فایل سناریو'],
      warnings: [],
    });
  }
});

// Atomic Transaction Commit Endpoint
app.post('/api/import/dialogue/commit', (req, res) => {
  // Snapshot current state in memory for atomic rollback
  const dbSnapshot = JSON.parse(JSON.stringify(storage.getDb()));

  try {
    const body: DialogueImportCommitPayload = req.body;
    const {
      dialogue_data,
      target_mode = 'new_project',
      target_project_id,
      new_project_title,
      character_mappings = {},
    } = body;

    if (!dialogue_data) {
      return res.status(400).json({
        error: 'invalid_payload',
        message: 'محتوای سناریو ارسال نشده است.',
      });
    }

    // Strict server-side validation
    const validation = DialogueImportValidator.validate(dialogue_data);
    if (!validation.valid) {
      return res.status(400).json({
        error: 'validation_failed',
        message: 'اعتبارسنجی ساختار سناریو ناموفق بود.',
        details: validation.errors,
      });
    }

    const db = storage.getDb();
    let targetProject: Project;

    if (target_mode === 'merge_existing') {
      if (!target_project_id) {
        return res.status(400).json({
          error: 'missing_target_project',
          message: 'شناسه پروژه هدف جهت الحاق مشخص نشده است.',
        });
      }
      const found = db.projects.find((p) => p.id === target_project_id);
      if (!found) {
        return res.status(404).json({
          error: 'target_project_not_found',
          message: 'پروژه هدف جهت الحاق یافت نشد.',
        });
      }
      targetProject = found;
      targetProject.updated_at = new Date().toISOString();
    } else {
      // Create brand new project
      const titleToUse = (
        new_project_title?.trim() ||
        dialogue_data.project.title?.trim() ||
        'پروژه جدید واردشده'
      ).trim();
      const now = new Date().toISOString();
      targetProject = {
        id: generateUUID(),
        title: titleToUse,
        language: dialogue_data.project.language || 'fa-IR',
        style: dialogue_data.project.style || 'پویانمایی هوش مصنوعی',
        created_at: now,
        updated_at: now,
      };
      db.projects.unshift(targetProject);
    }

    const now = new Date().toISOString();
    const resolvedCharMap = new Map<string, string>();
    const characterResolutionLog: Array<{
      external_id: string;
      external_name: string;
      action: 'create_new' | 'map_existing';
      internal_character_id: string;
      internal_name: string;
    }> = [];

    // Explicit Character Resolution
    for (const extChar of dialogue_data.characters) {
      const mapping = character_mappings[extChar.external_id];
      if (mapping && mapping.action === 'map_existing') {
        if (!mapping.target_character_id) {
          throw new Error(`شناسه کاراکتر مقصد برای شخصیت «${extChar.name}» مشخص نشده است.`);
        }
        const existing = db.characters.find(
          (c) => c.id === mapping.target_character_id && c.project_id === targetProject.id
        );
        if (!existing) {
          throw new Error(
            `شخصیت مقصد با شناسه ${mapping.target_character_id} در پروژه «${targetProject.title}» یافت نشد.`
          );
        }
        resolvedCharMap.set(extChar.external_id, existing.id);
        characterResolutionLog.push({
          external_id: extChar.external_id,
          external_name: extChar.name,
          action: 'map_existing',
          internal_character_id: existing.id,
          internal_name: existing.name,
        });
      } else {
        // Create new character
        const newCharId = generateUUID();
        const newCharName = (mapping?.custom_name?.trim() || extChar.name).trim();
        const newCharacter: Character = {
          id: newCharId,
          project_id: targetProject.id,
          name: newCharName,
          description: extChar.description || '',
          accent: 'فارسی معیار',
          voice_id: null,
          appearance_notes: extChar.appearance_notes || '',
          speaking_style: extChar.speaking_style || '',
          relationships: extChar.relationships || '',
          voice_name: extChar.suggested_voice || 'Charon',
          voice_speed:
            typeof extChar.suggested_speed === 'number' ? extChar.suggested_speed : 1.0,
          voice_pitch: 'default',
          voice_history: [],
          created_at: now,
          updated_at: now,
        };
        db.characters.push(newCharacter);
        resolvedCharMap.set(extChar.external_id, newCharId);
        characterResolutionLog.push({
          external_id: extChar.external_id,
          external_name: extChar.name,
          action: 'create_new',
          internal_character_id: newCharId,
          internal_name: newCharName,
        });
      }
    }

    // Determine baseline scene ord if merging into existing project
    const existingSceneCount = db.scenes.filter((s) => s.project_id === targetProject.id).length;
    let totalLinesImported = 0;

    // Import Scenes & Dialogues
    dialogue_data.scenes.forEach((sceneData, sIdx) => {
      const sceneId = generateUUID();
      const newScene: Scene = {
        id: sceneId,
        project_id: targetProject.id,
        title: sceneData.title.trim(),
        description: sceneData.shot_description || sceneData.narrative_notes || '',
        ord: existingSceneCount + sIdx,
        target_duration_ms: sceneData.target_duration_seconds
          ? sceneData.target_duration_seconds * 1000
          : null,
        location: sceneData.location || null,
        created_at: now,
        updated_at: now,
      };
      db.scenes.push(newScene);

      (sceneData.dialogues || []).forEach((lineData, lIdx) => {
        const mappedCharId = resolvedCharMap.get(lineData.character_ref);
        if (!mappedCharId) {
          throw new Error(
            `شخصیت مرجع "${lineData.character_ref}" در خط ${lineData.line_number} از صحنه "${sceneData.title}" حل‌وفصل نشده است.`
          );
        }

        let startMs: number | null = null;
        let endMs: number | null = null;

        if (
          lineData.timeline_plan?.estimated_start_ms !== undefined &&
          lineData.timeline_plan?.estimated_end_ms !== undefined
        ) {
          startMs = lineData.timeline_plan.estimated_start_ms;
          endMs = lineData.timeline_plan.estimated_end_ms;
        } else if (lineData.planned_duration_ms) {
          startMs = lineData.pause_before_ms || 0;
          endMs = startMs + lineData.planned_duration_ms;
        }

        const newLine: Line = {
          id: generateUUID(),
          scene_id: sceneId,
          character_id: mappedCharId,
          text: lineData.text.trim(),
          emotion: lineData.emotion?.trim() || 'neutral',
          delivery: lineData.delivery?.trim() || 'natural',
          ord: lIdx,
          start_ms: startMs,
          end_ms: endMs,
          revision: 1,
          audio_asset_id: null,
          audio_duration_ms: null,
          audio_status: 'none',
          audio_error: null,
          audio_voice_name: null,
          audio_model: null,
          audio_generated_at: null,
          pause_before_ms: lineData.pause_before_ms,
          pause_after_ms: lineData.pause_after_ms,
          narrative_notes: lineData.narrative_subtext,
          visual_prompt: lineData.visual_prompt,
          camera_prompt: lineData.camera_prompt,
          timing_is_estimated: true,
          timing_source: lineData.timeline_plan?.timing_source || 'external_script_plan',
          created_at: now,
          updated_at: now,
        };

        db.lines.push(newLine);
        totalLinesImported++;
      });
    });

    // Save atomically to db.json
    storage.save();

    const responsePayload: DialogueImportCommitResponse = {
      success: true,
      project_id: targetProject.id,
      project_title: targetProject.title,
      target_mode,
      imported_counts: {
        characters_created: characterResolutionLog.filter((c) => c.action === 'create_new').length,
        characters_mapped: characterResolutionLog.filter((c) => c.action === 'map_existing').length,
        scenes_created: dialogue_data.scenes.length,
        lines_created: totalLinesImported,
      },
      character_resolution: characterResolutionLog,
      warnings: validation.warnings,
      provenance: {
        source_system: dialogue_data.metadata?.source_system || 'ChatGPT / External AI',
        exported_at: dialogue_data.metadata?.exported_at || now,
        imported_at: now,
        timing_disclaimer:
          'تمامی زمان‌بندی‌ها برآورد متنی سناریو هستند و صوت ضبط‌شده تلقی نمی‌شوند (Estimated plan only).',
      },
    };

    res.status(201).json(responsePayload);
  } catch (err: any) {
    console.error('Import commit error, rolling back state:', err);
    // Atomic rollback to pristine snapshot
    (storage as any).db = dbSnapshot;
    storage.save();

    res.status(400).json({
      error: 'import_commit_failed',
      message: err.message || 'خطا در ثبت اطلاعات سناریو. پایگاه داده بدون تغییر باقی ماند.',
      rolled_back: true,
    });
  }
});

// ================= PHASE 3D: FULL AI PRODUCTION PROJECT IMPORT =================

// Downloadable ChatGPT Authoring Prompt Template
app.get('/api/import/production/template-prompt', (req, res) => {
  const file = path.join(__dirname, 'chatgpt-production-prompt-template.md');
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'قالب پرامپت یافت نشد.' });
  const prompt = fs.readFileSync(file, 'utf8');
  if (req.query.download === 'true') {
    res.setHeader('Content-Disposition', 'attachment; filename="chatgpt-production-prompt-template.md"');
    return res.type('text/markdown').send(prompt);
  }
  return res.json({ success: true, format: PRODUCTION_PROJECT_FORMAT, prompt });
});

// JSON Schema Definition for dialogue-production-project/1.0
app.get('/api/import/production/schema', (req, res) => {
  const schemaPath = path.join(__dirname, 'production-project.schema.json');
  if (!fs.existsSync(schemaPath)) {
    return res.status(404).json({ error: 'اسکیمای اعتبارسنجی پروژه کامل یافت نشد.' });
  }

  const content = fs.readFileSync(schemaPath, 'utf-8');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.query.download === 'true') {
    res.setHeader('Content-Disposition', 'attachment; filename="production-project.schema.json"');
  }
  res.send(content);
});

// Sample Production Project JSON file
app.get('/api/import/production/sample', (req, res) => {
  const samplePath = path.join(__dirname, 'sample-production-project.production.json');
  if (!fs.existsSync(samplePath)) {
    return res.status(404).json({ error: 'فایل نمونه پروژه کامل یافت نشد.' });
  }

  const content = fs.readFileSync(samplePath, 'utf-8');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.query.download === 'true') {
    res.setHeader('Content-Disposition', 'attachment; filename="sample-production-project.production.json"');
  }
  res.send(content);
});

// Validation & Non-Mutating Preview Endpoint
app.post('/api/import/production/preview', (req, res) => {
  try {
    console.log('[DEBUG] /api/import/production/preview - req.body keys:', Object.keys(req.body || {}));
    console.log('[DEBUG] req.body.project_data type:', typeof req.body?.project_data);
    console.log('[DEBUG] req.body.project_data?.format:', req.body?.project_data?.format);
    const rawData = req.body?.project_data || req.body;

    if (!rawData || typeof rawData !== 'object') {
      return res.status(400).json({
        valid: false,
        format: PRODUCTION_PROJECT_FORMAT,
        preview_token: '',
        checksum: '',
        errors: [{ field: 'root', message: 'محتوای فایل خالی است یا ساختار شیء JSON ندارد.', code: 'invalid_json_root', severity: 'error' }],
        warnings: [],
      });
    }

    const validation = ProductionImportService.validate(rawData);
    if (!validation.valid) {
      return res.status(400).json({
        valid: false,
        format: PRODUCTION_PROJECT_FORMAT,
        preview_token: '',
        checksum: '',
        errors: validation.errors,
        warnings: validation.warnings,
      });
    }

    const preview = ProductionImportService.generatePreview(rawData);
    res.json(preview);
  } catch (err: any) {
    console.error('Production project preview error:', err);
    res.status(500).json({
      valid: false,
      error: 'preview_generation_failed',
      message: err.message || 'خطا در ارزیابی پیش‌نمایش پروژه کامل.',
    });
  }
});

// Atomic Commit of Full Production Project
app.post('/api/import/production/commit', (req, res) => {
  const db = storage.getDb();
  const rawProjectData = req.body?.project_data;
  const payload = req.body;

  if (!rawProjectData || typeof rawProjectData !== 'object') {
    return res.status(400).json({
      error: 'missing_project_data',
      message: 'داده‌های ساختاریافته پروژه (project_data) در بدنه درخواست یافت نشد.',
    });
  }

  if (!payload.preview_token || !payload.checksum) {
    return res.status(400).json({
      error: 'missing_preview_token',
      message: 'توکن پیش‌نمایش (preview_token) و چک‌سام پرونده جهت تأیید اصالت الزامی هستند.',
    });
  }

  // Snapshot database for transactional rollback
  const dbSnapshot = JSON.parse(JSON.stringify(db));

  try {
    const commitResponse = ProductionImportService.executeAtomicCommit(
      db,
      rawProjectData,
      payload
    );

    storage.save();
    res.status(201).json(commitResponse);
  } catch (err: any) {
    console.error('Production project commit failed, rolling back:', err);
    // Atomic rollback to pristine snapshot
    (storage as any).db = dbSnapshot;
    storage.save();

    res.status(400).json({
      error: 'production_import_commit_failed',
      message: err.message || 'خطا در ثبت نهایی پروژه کامل. پایگاه داده به وضعیت قبلی بازگردانی شد.',
      rolled_back: true,
    });
  }
});

// Get Audit Report by ID
app.get('/api/import/production/reports/:id', (req, res) => {
  const db = storage.getDb();
  const reports = db.reports || [];
  const rep = reports.find((r) => r.id === req.params.id || r.project_id === req.params.id);

  if (!rep) {
    return res.status(404).json({ error: 'گزارش واردات پروژه یافت نشد.' });
  }

  res.json(rep);
});

// ================= PHASE-2: AI DIALOGUE GENERATION =================


// Vite middleware in dev or static files in prod
export async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR !== 'true',
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      
      // SPA fallback for Vite dev - serve index.html for non-API routes
      app.use('*', async (req, res, next) => {
        if (req.originalUrl.startsWith('/api/')) {
          return next();
        }
        
        try {
          const url = req.originalUrl;
          let template = fs.readFileSync(
            path.resolve(__dirname, 'index.html'),
            'utf-8'
          );
          template = await vite.transformIndexHtml(url, template);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
        } catch (e: any) {
          vite.ssrFixStacktrace(e);
          next(e);
        }
      });
    } catch (err) {
      console.error('❌ Vite server error:', err);
      process.exit(1);
    }
  } else {
    const distPath = process.env.ZARANIM_DIST_DIR || path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
    const server = app.listen(PORT, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
}

if (process.env.ZARANIM_DESKTOP !== '1') {
  startServer().then(() => console.log(`Dialogue Studio: http://127.0.0.1:${PORT}`)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
