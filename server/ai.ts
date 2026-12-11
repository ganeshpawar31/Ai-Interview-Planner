import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import { STARTER_QUESTIONS } from '../src/data/starterData';
import type {
  MockQuestionFeedback,
  MockQuestionItem,
  PracticeQuestion,
  QuestionFeedback,
  ResumeAnalysis,
  StudyTask,
} from '../src/types/planner';

export type AiProvider = 'gemini' | 'local-fallback';

const DEFAULT_PRIMARY_MODEL = 'gemini-4-hydrogen';
const DEFAULT_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_STABLE_FALLBACK_MODEL = 'gemini-2.5-flash';

function isValidKey(val?: string): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  return (
    trimmed.length > 0 &&
    trimmed !== 'MY_GEMINI_API_KEY' &&
    trimmed !== 'undefined' &&
    trimmed !== 'null'
  );
}

export function resolveGeminiApiKey(): string | null {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.API_KEY,
  ];
  for (const candidate of candidates) {
    if (isValidKey(candidate)) {
      return candidate.trim();
    }
  }

  for (const envFile of ['.env.local', '.env']) {
    const envPath = path.resolve(process.cwd(), envFile);
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
      for (const keyName of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'API_KEY']) {
        const val = process.env[keyName];
        if (isValidKey(val)) {
          return val.trim();
        }
      }
    }
  }

  return null;
}

export function getActiveModelName(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_PRIMARY_MODEL;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractRawErrorDetails(error: unknown): {
  status: number;
  message: string;
  apiStatus?: string;
} {
  const err = error as { status?: number; message?: string };
  let status = typeof err?.status === 'number' && err.status >= 400 ? err.status : 500;
  let message = err?.message || 'Unexpected error communicating with AI service.';
  let apiStatus: string | undefined;

  if (message.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(message) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') status = parsed.error.code;
        if (parsed.error.message) message = parsed.error.message;
        if (parsed.error.status) apiStatus = parsed.error.status;
      }
    } catch {
      // Keep original message if not JSON
    }
  }

  return { status, message, apiStatus };
}

export function formatGeminiError(error: unknown): { status: number; message: string } {
  const { status, message, apiStatus } = extractRawErrorDetails(error);
  const lower = message.toLowerCase();

  if (
    lower.includes('not configured on the server') ||
    lower.includes('not configured in environment')
  ) {
    return { status: 500, message };
  }

  if (
    status === 401 ||
    status === 403 ||
    apiStatus === 'PERMISSION_DENIED' ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid')
  ) {
    return {
      status,
      message:
        'Your Gemini API key was rejected or lacks permission. Please verify GEMINI_API_KEY in .env.local.',
    };
  }

  if (status === 429 || apiStatus === 'RESOURCE_EXHAUSTED') {
    return {
      status: 429,
      message:
        'AI rate limit or quota reached. Please wait a moment and try again, or check your Gemini API quota.',
    };
  }

  if (status === 503 || apiStatus === 'UNAVAILABLE') {
    return {
      status: 503,
      message:
        'The AI service is temporarily experiencing high demand. Please try again in a few seconds.',
    };
  }

  if (status === 404 || apiStatus === 'NOT_FOUND') {
    return {
      status: 404,
      message: 'The selected AI model is currently unavailable. Please try again.',
    };
  }

  return { status, message };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseJsonResponse<T>(rawText: string | undefined, fallbackValue: T): T {
  const cleaned = (rawText ?? '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    return fallbackValue;
  }
  return JSON.parse(cleaned) as T;
}

async function generateStructuredJson<T>(params: {
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'];
  responseSchema: Schema;
  fallbackValue: T;
}): Promise<T> {
  const ai = getGeminiClient();
  if (!ai) {
    const err = new Error(
      'Gemini API key is not configured on the server. Add GEMINI_API_KEY in .env.local.'
    ) as Error & { status?: number };
    err.status = 500;
    throw err;
  }

  const primary = getActiveModelName();
  const secondary = process.env.GEMINI_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
  const modelsToTry = Array.from(
    new Set([primary, secondary, DEFAULT_STABLE_FALLBACK_MODEL])
  );
  let lastError: unknown;

  for (const model of modelsToTry) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: params.contents,
          config: {
            ...(model === DEFAULT_PRIMARY_MODEL
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
          },
        });
        return parseJsonResponse<T>(response.text, params.fallbackValue);
      } catch (err) {
        lastError = err;
        const { status, apiStatus, message } = extractRawErrorDetails(err);
        const isNotFound = status === 404 || apiStatus === 'NOT_FOUND';
        const isTransient =
          status === 503 ||
          status === 502 ||
          status === 504 ||
          status === 429 ||
          apiStatus === 'UNAVAILABLE';

        console.error(
          `Gemini request failed (model=${model}, attempt=${attempt}/${maxAttempts}, status=${status}, apiStatus=${apiStatus ?? 'none'}): ${message}`
        );

        if (isNotFound) {
          break; // Try next model in fallback list
        }
        if (!isTransient) {
          throw err;
        }
        if (attempt < maxAttempts) {
          await sleep(500 * attempt);
        }
      }
    }
  }

  throw lastError;
}

function shouldUseLocalFallback(): boolean {
  if (resolveGeminiApiKey()) return false;
  return process.env.REQUIRE_GEMINI_KEY !== 'true';
}

// ---------- Local Heuristic Fallback Implementations (when GEMINI_API_KEY is unset) ----------

function extractReadableTextFromPdfBase64(pdfBase64: string): string {
  try {
    const buf = Buffer.from(pdfBase64, 'base64');
    const raw = buf.toString('latin1');
    const chunks: string[] = [];
    const textRegex = /\(([^()\\]{3,120})\)/g;
    let match: RegExpExecArray | null;
    while ((match = textRegex.exec(raw)) !== null) {
      const cleaned = match[1].replace(/[^\x20-\x7E]/g, ' ').trim();
      if (cleaned.length >= 3 && /[a-zA-Z]{2,}/.test(cleaned)) {
        chunks.push(cleaned);
      }
    }
    if (chunks.length > 0) {
      return chunks.join(' ');
    }
    const asciiRuns = raw.match(/[A-Za-z0-9.,@+\-/#: ]{8,}/g) || [];
    return asciiRuns
      .filter((s) => !s.includes('endobj') && !s.includes('stream') && !s.includes('PDF-'))
      .slice(0, 80)
      .join(' ');
  } catch {
    return '';
  }
}

const SKILL_CATALOG: Array<{
  category: string;
  skills: string[];
}> = [
  {
    category: 'Programming Languages',
    skills: ['Python', 'Java', 'JavaScript', 'TypeScript', 'C++', 'C', 'SQL', 'Go'],
  },
  {
    category: 'Frameworks & Web',
    skills: ['React', 'Node.js', 'Express.js', 'FastAPI', 'Django', 'Spring Boot', 'Next.js', 'Tailwind CSS', 'HTML', 'CSS'],
  },
  {
    category: 'Data & Infrastructure',
    skills: ['PostgreSQL', 'MySQL', 'MongoDB', 'SQLite', 'Pandas', 'NumPy', 'scikit-learn', 'Power BI', 'Docker', 'Git', 'Linux', 'REST APIs'],
  },
];

const ROLE_SKILL_WEIGHTS: Record<string, string[]> = {
  'Software Engineer': ['Java', 'Python', 'C++', 'SQL', 'React', 'Node.js', 'Git', 'Docker', 'REST APIs', 'PostgreSQL'],
  'Python Developer': ['Python', 'FastAPI', 'Django', 'SQL', 'PostgreSQL', 'Docker', 'Git', 'REST APIs', 'Pandas'],
  'Java Developer': ['Java', 'Spring Boot', 'SQL', 'PostgreSQL', 'MySQL', 'REST APIs', 'Docker', 'Git'],
  'Web Developer': ['JavaScript', 'TypeScript', 'React', 'Node.js', 'Express.js', 'Tailwind CSS', 'HTML', 'CSS', 'MongoDB', 'REST APIs'],
  'Data Analyst': ['Python', 'SQL', 'Pandas', 'NumPy', 'Power BI', 'PostgreSQL', 'MySQL', 'scikit-learn'],
};

function analyzeResumeLocally(params: {
  pdfBase64?: string;
  fileName?: string;
  resumeText?: string;
}): Omit<ResumeAnalysis, 'fileName' | 'analyzedAt'> {
  const extractedPdfText = params.pdfBase64 ? extractReadableTextFromPdfBase64(params.pdfBase64) : '';
  const text = `${params.resumeText || ''}\n${extractedPdfText}`.trim();
  const lower = text.toLowerCase();

  const lines = (params.resumeText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const firstLine = lines[0] || '';
  const candidateName =
    firstLine && firstLine.length <= 45 && /^[A-Za-z .'-]+$/.test(firstLine)
      ? firstLine
          .split(/\s+/)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(' ')
      : params.fileName
        ? params.fileName.replace(/\.(pdf|txt|md)$/i, '').replace(/[_-]+/g, ' ')
        : 'Student Candidate';

  const degreeMatches = ['MCA', 'B.Tech', 'BCA', 'B.Sc', 'M.Tech', 'BE'].filter((deg) =>
    new RegExp(`\\b${deg.replace('.', '\\.')}\\b`, 'i').test(text)
  );
  const cgpaMatch = text.match(/(?:CGPA|GPA)[:\s]*([0-9]+(?:\.[0-9]+)?(?:\s*\/\s*10)?)/i);
  const educationVerified = degreeMatches.length > 0;
  const educationSummary = educationVerified
    ? `${degreeMatches.join(' / ')}${cgpaMatch ? ` (CGPA ${cgpaMatch[1]})` : ''} — Academic details detected`
    : 'Academic degree not explicitly detected — add degree, institution, and graduation year';

  const extractedSkills = SKILL_CATALOG.map((group) => ({
    category: group.category,
    items: group.skills.filter((skill) => {
      const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(text);
    }),
  })).filter((g) => g.items.length > 0);

  if (extractedSkills.length === 0) {
    extractedSkills.push({
      category: 'General Technical Readiness',
      items: ['Problem Solving', 'Core CS Fundamentals'],
    });
  }

  const flatSkills = new Set(extractedSkills.flatMap((g) => g.items.map((s) => s.toLowerCase())));

  const recommendedRoles = Object.entries(ROLE_SKILL_WEIGHTS)
    .map(([role, expected]) => {
      const matched = expected.filter((s) => flatSkills.has(s.toLowerCase()));
      const ratio = matched.length / expected.length;
      const matchPercent = Math.min(95, Math.max(52, Math.round(50 + ratio * 45)));
      const rationale =
        matched.length > 0
          ? `Matched ${matched.length} core skills (${matched.slice(0, 4).join(', ')}) aligned with ${role} fresher interviews.`
          : `Foundational profile suitable to build toward ${role} by adding hands-on projects.`;
      return { role, matchPercent, rationale };
    })
    .sort((a, b) => b.matchPercent - a.matchPercent);

  const hasMetrics = /\d+%|\d+ms|\d+\+|latency|throughput|users|students/i.test(text);
  const hasProjects = /project|built|developed|implemented|capstone|hackathon/i.test(lower);
  const hasTesting = /jest|pytest|junit|unit test|ci\/cd|testing/i.test(lower);
  const hasCoreCs = /\b(dsa|data structures|algorithms|dbms|operating systems|os|oop|computer networks)\b/i.test(lower);

  const readinessScore = Math.min(
    94,
    Math.max(
      54,
      48 +
        Math.min(22, flatSkills.size * 2) +
        (educationVerified ? 8 : 0) +
        (hasProjects ? 8 : 0) +
        (hasMetrics ? 5 : 0) +
        (hasCoreCs ? 3 : 0)
    )
  );

  const strengths: string[] = [];
  if (educationVerified) strengths.push(`Clear academic track detected (${degreeMatches.join(', ')}).`);
  if (flatSkills.size >= 5) strengths.push(`Broad technical stack across ${flatSkills.size} recognized tools and languages.`);
  if (hasProjects) strengths.push('Includes concrete project implementation experience.');
  if (hasMetrics) strengths.push('Uses quantified impact or scale metrics in resume bullets.');
  if (strengths.length === 0) strengths.push('Clean baseline structure ready for targeted fresher role tailoring.');

  const improvementAreas: string[] = [];
  if (!hasTesting) improvementAreas.push('Add automated testing experience (PyTest, Jest, or JUnit) and Git CI workflows.');
  if (!hasMetrics) improvementAreas.push('Quantify project impact (e.g., API latency reduction, users served, or accuracy %).');
  if (!hasCoreCs) improvementAreas.push('Include a Core CS Subjects line covering DSA, DBMS, OOP, OS, and Computer Networks.');
  if (!educationVerified) improvementAreas.push('State your degree, college, graduation year, and CGPA clearly near the top.');

  return {
    candidateName,
    educationSummary,
    educationVerified,
    overallReadiness: readinessScore,
    summaryFeedback: `Analyzed ${flatSkills.size} technical skills (${recommendedRoles[0]?.role} top match at ${recommendedRoles[0]?.matchPercent}%). ${
      improvementAreas[0] || 'Continue practicing timed mock interviews to raise readiness.'
    }`,
    extractedSkills,
    recommendedRoles,
    strengths,
    improvementAreas,
  };
}

const EXTRA_QUESTION_TEMPLATES: Array<Omit<PracticeQuestion, 'id' | 'isAiGenerated'>> = [
  {
    role: 'Software Engineer',
    difficulty: 'Fresher',
    roundType: 'Technical',
    topic: 'REST APIs & HTTP',
    prompt: 'What makes a REST API idempotent, and how do PUT, POST, and PATCH differ in practice?',
    hints: ['Consider retrying a failed network request safely.', 'Compare full replacement vs partial update vs resource creation.'],
    modelAnswer:
      'An HTTP method is idempotent if executing the same request multiple times produces the same server state as executing it once. GET, PUT, and DELETE are idempotent; POST is generally not idempotent because repeating it creates duplicate resources. PUT replaces an entire resource at a known URI, while PATCH applies partial updates.',
    keyPoints: ['Define idempotency clearly.', 'Contrast POST vs PUT vs PATCH.', 'Mention safe retry behavior in distributed systems.'],
  },
  {
    role: 'Software Engineer',
    difficulty: 'Intermediate',
    roundType: 'Technical',
    topic: 'Caching & Performance',
    prompt: 'Explain the cache-aside (lazy loading) pattern and how you would prevent stale reads after database updates.',
    hints: ['Trace read hit, read miss, and write invalidation steps.', 'Think about TTLs and write-through/invalidation trade-offs.'],
    modelAnswer:
      'In cache-aside, the application checks Redis/cache first; on a miss it reads from the database, populates the cache with a TTL, and returns the data. On writes, the service updates the database and deletes (invalidates) the cache key so subsequent reads fetch fresh state, with a bounded TTL as a safety net against race conditions.',
    keyPoints: ['Walk through read hit/miss flow.', 'Explain cache invalidation on writes.', 'Mention TTL safety net and thundering herd mitigation.'],
  },
  {
    role: 'Python Developer',
    difficulty: 'Fresher',
    roundType: 'Technical',
    topic: 'Decorators & Closures',
    prompt: 'How do Python decorators work under the hood, and when would you use functools.wraps?',
    hints: ['Functions are first-class objects in Python.', 'Think about preserving __name__ and __doc__ metadata.'],
    modelAnswer:
      'A decorator is a higher-order function that accepts a target function, defines an inner wrapper closure that adds pre/post behavior (like logging, timing, or auth checks), and returns the wrapper. Applying @functools.wraps(func) copies the original function metadata (__name__, __doc__, signature) onto the wrapper for clean debugging and introspection.',
    keyPoints: ['Explain closures and higher-order functions.', 'Show wrapper calling original func(*args, **kwargs).', 'Explain why functools.wraps matters.'],
  },
  {
    role: 'Java Developer',
    difficulty: 'Fresher',
    roundType: 'Technical',
    topic: 'Equals & HashCode',
    prompt: 'What is the contract between equals() and hashCode() in Java, and what breaks in a HashMap if you override only one?',
    hints: ['Think about how HashMap locates a bucket before calling equals().', 'Test what happens when two equal logical objects return different hash codes.'],
    modelAnswer:
      'If two objects are equal according to equals(), they MUST return the same hashCode() integer. HashMap uses hashCode() to pick the bucket first and equals() to compare keys inside that bucket. Overriding equals() without hashCode() causes logically equal keys to land in different buckets, breaking get() and causing duplicate keys in HashSet.',
    keyPoints: ['State the exact equals/hashCode contract.', 'Explain bucket lookup + collision check.', 'Describe HashSet/HashMap failure mode.'],
  },
  {
    role: 'Web Developer',
    difficulty: 'Fresher',
    roundType: 'Technical',
    topic: 'React Effects & Lifecycle',
    prompt: 'Why should async data fetching inside useEffect handle cleanup or AbortController cancellation?',
    hints: ['Think about fast filter switches or component unmounting.', 'Consider out-of-order network responses causing race conditions.'],
    modelAnswer:
      'If a user changes a filter quickly or navigates away before an API request finishes, an older slower response can overwrite newer state or update an unmounted component. Returning a cleanup function in useEffect that aborts an AbortController (or ignores stale responses via a boolean flag) prevents race conditions and stale UI.',
    keyPoints: ['Identify out-of-order response race conditions.', 'Show AbortController in useEffect cleanup.', 'Avoid setting state from stale requests.'],
  },
  {
    role: 'Data Analyst',
    difficulty: 'Fresher',
    roundType: 'Technical',
    topic: 'SQL Joins & Nulls',
    prompt: 'How does a LEFT JOIN behave when you place a filter on the right-hand table in the WHERE clause vs the ON clause?',
    hints: ['Remember NULL values produced for unmatched right-hand rows.', 'Trace when WHERE runs relative to JOIN.'],
    modelAnswer:
      'Putting a condition on the right table in the ON clause filters right-table rows before matching, preserving unmatched left rows with NULLs. Putting that same condition in the WHERE clause runs after the join and discards rows where right columns are NULL, silently converting your LEFT JOIN into an INNER JOIN.',
    keyPoints: ['Explain ON filtering vs WHERE filtering.', 'Describe how NULLs get eliminated by WHERE.', 'Show when each placement is intentional.'],
  },
  {
    role: 'Software Engineer',
    difficulty: 'Fresher',
    roundType: 'HR Behavioral',
    topic: 'Time Management & Deadlines',
    prompt: 'Tell me about a time you had multiple academic deadlines or project tasks competing for your time. How did you prioritize?',
    hints: ['Use the STAR structure.', 'Mention criteria used to rank urgency vs impact.'],
    modelAnswer:
      'Situation: During my final semester, an MCA capstone demo and two lab submissions fell in the same week. Task: Deliver all three on schedule without cutting core quality. Action: I listed deliverables, locked the MVP API schema early so teammates weren’t blocked, time-boxed daily blocks, and finished lab assignments two days early. Result: Submitted both labs ahead of deadline and delivered a bug-free live demo.',
    keyPoints: ['Follow STAR format cleanly.', 'Explain explicit prioritization criteria.', 'End with a measurable positive outcome.'],
  },
];

function generateQuestionsLocally(params: {
  role: string;
  difficulty: string;
  roundType: string;
  resumeSkills?: string[];
  count: number;
}): PracticeQuestion[] {
  const pool = [...STARTER_QUESTIONS, ...EXTRA_QUESTION_TEMPLATES];
  const scored = pool
    .map((q) => {
      let score = 0;
      if (q.role === params.role) score += 4;
      if (q.roundType === params.roundType) score += 3;
      if (q.difficulty === params.difficulty) score += 2;
      return { q, score };
    })
    .sort((a, b) => b.score - a.score);

  const selected: PracticeQuestion[] = [];
  const usedPrompts = new Set<string>();
  const skillsSnippet =
    params.resumeSkills && params.resumeSkills.length > 0
      ? params.resumeSkills.slice(0, 3).join(', ')
      : params.role;

  for (const item of scored) {
    if (selected.length >= params.count) break;
    if (usedPrompts.has(item.q.prompt)) continue;
    usedPrompts.add(item.q.prompt);
    selected.push({
      id: `ai-${Date.now()}-${selected.length}`,
      role: params.role,
      difficulty: params.difficulty,
      roundType: params.roundType,
      topic: item.q.topic,
      prompt: item.q.prompt,
      hints: item.q.hints,
      modelAnswer: item.q.modelAnswer,
      keyPoints: item.q.keyPoints,
      isAiGenerated: true,
    });
  }

  while (selected.length < params.count) {
    const idx = selected.length;
    selected.push({
      id: `ai-${Date.now()}-${idx}`,
      role: params.role,
      difficulty: params.difficulty,
      roundType: params.roundType,
      topic: `${params.role} Applied Scenario`,
      prompt:
        params.roundType === 'HR Behavioral'
          ? `Describe a situation where you learned a new skill (${skillsSnippet}) quickly to unblock a project goal.`
          : `Walk through how you would design, test, and debug a production feature using ${skillsSnippet} for a ${params.difficulty} ${params.role} assignment.`,
      hints: [
        'Structure your answer from problem definition to trade-offs and verification.',
        'Include one concrete example from your coursework or project.',
      ],
      modelAnswer:
        params.roundType === 'HR Behavioral'
          ? 'Use STAR: define the project goal (Situation/Task), explain how you broke down documentation and built a small prototype (Action), and state the measurable delivery outcome (Result).'
          : `Clarify inputs/outputs and edge cases first, structure modular components with clear error handling using ${skillsSnippet}, add unit/integration tests, and validate performance under realistic load.`,
      keyPoints: [
        'Clear problem framing and assumptions.',
        'Concrete technical or STAR structure.',
        'Validation, edge cases, and measurable outcome.',
      ],
      isAiGenerated: true,
    });
  }

  return selected;
}

function evaluateAnswerLocally(params: {
  questionPrompt: string;
  modelAnswer: string;
  userAnswer: string;
  roundType?: string;
}): QuestionFeedback {
  const answer = params.userAnswer.trim();
  const words = answer.split(/\s+/).filter(Boolean);
  const wordCount = words.length;

  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where',
    'what', 'which', 'would', 'could', 'should', 'have', 'has', 'been', 'using',
    'used', 'are', 'was', 'were', 'can', 'will', 'not', 'but', 'than', 'then',
  ]);

  const refTerms = Array.from(
    new Set(
      (params.modelAnswer || params.questionPrompt)
        .toLowerCase()
        .replace(/[^a-z0-9+.# ]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !stopWords.has(w))
    )
  );

  const ansLower = answer.toLowerCase();
  const matchedTerms = refTerms.filter((t) => ansLower.includes(t));
  const missedTerms = refTerms.filter((t) => !ansLower.includes(t));

  const coverage = refTerms.length > 0 ? matchedTerms.length / Math.min(10, refTerms.length) : 0.4;
  const lengthScore = Math.min(1, wordCount / 45);
  const structureBonus = /[,.;:\n]/.test(answer) ? 8 : 0;

  let score = Math.round(25 + coverage * 45 + lengthScore * 22 + structureBonus);
  if (wordCount < 6) score = Math.min(score, 28);
  score = Math.max(10, Math.min(96, score));

  const strengths: string[] = [];
  if (matchedTerms.length >= 2) {
    strengths.push(`Addressed relevant concepts (${matchedTerms.slice(0, 4).join(', ')}).`);
  }
  if (wordCount >= 25) {
    strengths.push('Provided a reasonably detailed explanation rather than a one-line phrase.');
  }
  if (strengths.length === 0) {
    strengths.push('Attempted a direct response to the prompt.');
  }

  const suggestions: string[] = [];
  if (wordCount < 25) {
    suggestions.push('Expand with an example and explicit trade-offs or complexity/outcome details.');
  }
  if (params.roundType === 'HR Behavioral' && !/(situation|task|action|result|when|outcome|impact)/i.test(ansLower)) {
    suggestions.push('Organize your story explicitly around Situation, Task, Action, and measurable Result (STAR).');
  } else {
    suggestions.push('Lead with a concise 1-sentence core definition, then justify why it works or fails.');
  }

  const missingConcepts = missedTerms.slice(0, 3).map((t) => `Consider covering "${t}"`);

  return {
    score,
    strengths,
    suggestions,
    missingConcepts,
  };
}

// ---------- Exported AI Operations ----------

export async function analyzeResumeWithAi(params: {
  pdfBase64?: string;
  fileName?: string;
  resumeText?: string;
}): Promise<Omit<ResumeAnalysis, 'fileName' | 'analyzedAt'> & { aiProvider: AiProvider }> {
  if (shouldUseLocalFallback()) {
    return {
      ...analyzeResumeLocally(params),
      aiProvider: 'local-fallback',
    };
  }

  const promptText = `You are a campus placement career advisor for MCA, B.Tech, and BCA college students and freshers.
Analyze the provided candidate resume${params.fileName ? ` (${params.fileName})` : ''}.
Extract the candidate's name (or "Student Candidate" if omitted), verify academic/education details (degree, college/stream, graduation status, projects), categorize technical skills accurately, evaluate readiness for entry-level campus placements, recommend the best matching roles among: Python Developer, Java Developer, Web Developer, Data Analyst, and Software Engineer, and provide concrete strengths and actionable resume improvement steps.`;

  const contents = params.pdfBase64
    ? {
        parts: [
          {
            inlineData: {
              mimeType: 'application/pdf',
              data: params.pdfBase64,
            },
          },
          { text: promptText },
        ],
      }
    : `${promptText}\n\nResume Content:\n${params.resumeText}`;

  const parsed = await generateStructuredJson<Omit<ResumeAnalysis, 'fileName' | 'analyzedAt'>>({
    contents,
    fallbackValue: {} as Omit<ResumeAnalysis, 'fileName' | 'analyzedAt'>,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        candidateName: { type: Type.STRING },
        educationSummary: { type: Type.STRING },
        educationVerified: { type: Type.BOOLEAN },
        overallReadiness: { type: Type.INTEGER },
        summaryFeedback: { type: Type.STRING },
        extractedSkills: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              category: { type: Type.STRING },
              items: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['category', 'items'],
          },
        },
        recommendedRoles: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              role: { type: Type.STRING },
              matchPercent: { type: Type.INTEGER },
              rationale: { type: Type.STRING },
            },
            required: ['role', 'matchPercent', 'rationale'],
          },
        },
        strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
        improvementAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'candidateName',
        'educationSummary',
        'educationVerified',
        'overallReadiness',
        'summaryFeedback',
        'extractedSkills',
        'recommendedRoles',
        'strengths',
        'improvementAreas',
      ],
    },
  });

  return { ...parsed, aiProvider: 'gemini' };
}

export async function generateQuestionsWithAi(params: {
  role: string;
  difficulty: string;
  roundType: string;
  resumeSkills?: string[];
  count: number;
}): Promise<{ questions: PracticeQuestion[]; aiProvider: AiProvider }> {
  const safeCount = Math.min(Math.max(Number(params.count) || 4, 1), 8);

  if (shouldUseLocalFallback()) {
    return {
      questions: generateQuestionsLocally({ ...params, count: safeCount }),
      aiProvider: 'local-fallback',
    };
  }

  const skillsContext =
    Array.isArray(params.resumeSkills) && params.resumeSkills.length > 0
      ? `Tailor where relevant to the student's known skills: ${params.resumeSkills.slice(0, 12).join(', ')}.`
      : '';

  const rawList = await generateStructuredJson<
    Array<{
      topic: string;
      prompt: string;
      hints: string[];
      modelAnswer: string;
      keyPoints: string[];
    }>
  >({
    contents: `Generate ${safeCount} realistic campus placement interview questions for an MCA/B.Tech/BCA student.
Target Role: ${params.role}
Experience Level: ${params.difficulty}
Round Type: ${params.roundType}
${skillsContext}
Include a concise topic label, clear question prompt, 2 helpful hints, a structured model answer (using STAR method if HR Behavioral, or clear code/concept explanation if Technical), and 3 key evaluation bullet points.`,
    fallbackValue: [],
    responseSchema: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          prompt: { type: Type.STRING },
          hints: { type: Type.ARRAY, items: { type: Type.STRING } },
          modelAnswer: { type: Type.STRING },
          keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['topic', 'prompt', 'hints', 'modelAnswer', 'keyPoints'],
      },
    },
  });

  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error('The AI service returned an empty question list. Please try again.');
  }

  const questions: PracticeQuestion[] = rawList.map((q, idx) => ({
    id: `ai-${Date.now()}-${idx}`,
    role: params.role,
    difficulty: params.difficulty,
    roundType: params.roundType,
    topic: q.topic || 'General',
    prompt: q.prompt,
    hints: Array.isArray(q.hints) ? q.hints : [],
    modelAnswer: q.modelAnswer || '',
    keyPoints: Array.isArray(q.keyPoints) ? q.keyPoints : [],
    isAiGenerated: true,
  }));

  return { questions, aiProvider: 'gemini' };
}

export async function evaluatePracticeAnswerWithAi(params: {
  questionPrompt: string;
  modelAnswer: string;
  userAnswer: string;
  role: string;
  difficulty: string;
}): Promise<QuestionFeedback & { aiProvider: AiProvider }> {
  if (shouldUseLocalFallback()) {
    return {
      ...evaluateAnswerLocally(params),
      aiProvider: 'local-fallback',
    };
  }

  const feedback = await generateStructuredJson<QuestionFeedback>({
    contents: `Evaluate this student's interview practice answer for a ${params.difficulty} ${params.role} role.
Question: ${params.questionPrompt}
Reference Model Answer: ${params.modelAnswer}
Student Answer: ${params.userAnswer}
Provide a fair score (0-100), what they did well, concrete clarity/structure suggestions, and any missing key concepts.`,
    fallbackValue: {
      score: 0,
      strengths: [],
      suggestions: [],
      missingConcepts: [],
    },
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        score: { type: Type.INTEGER },
        strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
        suggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
        missingConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['score', 'strengths', 'suggestions', 'missingConcepts'],
    },
  });

  return { ...feedback, aiProvider: 'gemini' };
}

export async function startMockInterviewWithAi(params: {
  role: string;
  difficulty: string;
  roundType: string;
  questionCount: number;
  resumeSkills?: string[];
}): Promise<{ questions: MockQuestionItem[]; aiProvider: AiProvider }> {
  const safeCount = Math.min(Math.max(Number(params.questionCount) || 3, 2), 6);

  if (shouldUseLocalFallback()) {
    const generated = generateQuestionsLocally({
      role: params.role,
      difficulty: params.difficulty,
      roundType: params.roundType,
      resumeSkills: params.resumeSkills,
      count: safeCount,
    });
    return {
      questions: generated.map((g) => ({
        topic: g.topic,
        question: g.prompt,
        expectedFocus: g.keyPoints.join('; '),
      })),
      aiProvider: 'local-fallback',
    };
  }

  const skillsNote =
    Array.isArray(params.resumeSkills) && params.resumeSkills.length > 0
      ? `Student resume includes: ${params.resumeSkills.slice(0, 10).join(', ')}. Include at least one question connecting their background.`
      : '';

  const items = await generateStructuredJson<MockQuestionItem[]>({
    contents: `Create a ${safeCount}-question campus placement mock interview for a ${params.difficulty} ${params.role} candidate in a ${params.roundType} round.
${skillsNote}
Progress from foundational to applied scenario questions. Keep prompts clear and interview-realistic.`,
    fallbackValue: [],
    responseSchema: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          question: { type: Type.STRING },
          expectedFocus: { type: Type.STRING },
        },
        required: ['topic', 'question', 'expectedFocus'],
      },
    },
  });

  return { questions: items, aiProvider: 'gemini' };
}

export async function evaluateMockInterviewWithAi(params: {
  role: string;
  difficulty: string;
  roundType: string;
  qaPairs: Array<{ question: string; topic: string; answer: string }>;
}): Promise<{
  overallScore: number;
  technicalAccuracy: number;
  clarityStructure: number;
  completeness: number;
  weakTopics: string[];
  summaryFeedback: string;
  perQuestionFeedback: MockQuestionFeedback[];
  aiProvider: AiProvider;
}> {
  if (shouldUseLocalFallback()) {
    const perQuestionFeedback: MockQuestionFeedback[] = params.qaPairs.map((pair) => {
      const trimmed = pair.answer.trim();
      const matchingStarter = [...STARTER_QUESTIONS, ...EXTRA_QUESTION_TEMPLATES].find(
        (q) => q.prompt.toLowerCase() === pair.question.toLowerCase()
      );
      const modelAnswer =
        matchingStarter?.modelAnswer ||
        `Structure your ${pair.topic} answer clearly: define the core principle, provide an example from your ${params.role} work, and mention edge cases or measurable results.`;

      if (!trimmed) {
        return {
          question: pair.question,
          topic: pair.topic,
          score: 10,
          feedback: 'No answer was submitted for this question.',
          clarityTip: 'Even under time pressure, outline key steps or assumptions instead of leaving it blank.',
          modelAnswer,
        };
      }

      const evalResult = evaluateAnswerLocally({
        questionPrompt: pair.question,
        modelAnswer,
        userAnswer: trimmed,
        roundType: params.roundType,
      });

      return {
        question: pair.question,
        topic: pair.topic,
        score: evalResult.score,
        feedback: evalResult.strengths[0] || 'Relevant attempt.',
        clarityTip: evalResult.suggestions[0] || 'Keep structure tight with a concrete example.',
        modelAnswer,
      };
    });

    const avg = Math.round(
      perQuestionFeedback.reduce((sum, item) => sum + item.score, 0) / perQuestionFeedback.length
    );
    const weakTopics = Array.from(
      new Set(
        perQuestionFeedback
          .filter((item) => item.score < 70)
          .map((item) => item.topic)
      )
    );

    return {
      overallScore: avg,
      technicalAccuracy: Math.min(100, Math.max(10, avg + 2)),
      clarityStructure: Math.min(100, Math.max(10, avg - 2)),
      completeness: avg,
      weakTopics: weakTopics.length > 0 ? weakTopics : [params.qaPairs[0]?.topic || params.role],
      summaryFeedback:
        avg >= 75
          ? `Good ${params.roundType} mock performance (${avg}/100) for ${params.role}. Focus on tightening concrete examples and trade-offs.`
          : `Scored ${avg}/100 in this ${params.roundType} round. Review the model answers below and add the flagged weak topics to your weekly study plan.`,
      perQuestionFeedback,
      aiProvider: 'local-fallback',
    };
  }

  const transcript = params.qaPairs
    .map(
      (item, idx) =>
        `Q${idx + 1} [${item.topic}]: ${item.question}\nCandidate Answer: ${item.answer.trim() || '(No answer submitted)'}`
    )
    .join('\n\n');

  const evaluation = await generateStructuredJson<{
    overallScore: number;
    technicalAccuracy: number;
    clarityStructure: number;
    completeness: number;
    weakTopics: string[];
    summaryFeedback: string;
    perQuestionFeedback: MockQuestionFeedback[];
  }>({
    contents: `You are a senior technical & HR campus placement interviewer evaluating a ${params.difficulty} ${params.role} (${params.roundType} round) mock interview.
Evaluate each answer honestly (give low scores for blank or superficial answers, high scores for accurate, structured answers with examples).
Provide overall scores (0-100), weak topics to revise, a concise executive summary, and per-question feedback with clarity tips and a crisp structured model answer.

Transcript:
${transcript}`,
    fallbackValue: {
      overallScore: 0,
      technicalAccuracy: 0,
      clarityStructure: 0,
      completeness: 0,
      weakTopics: [],
      summaryFeedback: '',
      perQuestionFeedback: [],
    },
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        overallScore: { type: Type.INTEGER },
        technicalAccuracy: { type: Type.INTEGER },
        clarityStructure: { type: Type.INTEGER },
        completeness: { type: Type.INTEGER },
        weakTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
        summaryFeedback: { type: Type.STRING },
        perQuestionFeedback: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              question: { type: Type.STRING },
              topic: { type: Type.STRING },
              score: { type: Type.INTEGER },
              feedback: { type: Type.STRING },
              clarityTip: { type: Type.STRING },
              modelAnswer: { type: Type.STRING },
            },
            required: ['question', 'topic', 'score', 'feedback', 'clarityTip', 'modelAnswer'],
          },
        },
      },
      required: [
        'overallScore',
        'technicalAccuracy',
        'clarityStructure',
        'completeness',
        'weakTopics',
        'summaryFeedback',
        'perQuestionFeedback',
      ],
    },
  });

  return { ...evaluation, aiProvider: 'gemini' };
}

export async function generateStudyPlanWithAi(params: {
  targetRole: string;
  difficulty: string;
  weakTopics: string[];
  weeklyHoursGoal: number;
  degreeTrack: string;
}): Promise<{ tasks: StudyTask[]; aiProvider: AiProvider }> {
  if (shouldUseLocalFallback()) {
    const topics =
      params.weakTopics.length > 0
        ? params.weakTopics
        : ['Core DSA & Complexity', 'SQL & DBMS Indexing', 'STAR Behavioral Storytelling'];
    const totalMinutes = Math.max(180, Math.round((params.weeklyHoursGoal || 10) * 60));
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const perBlock = Math.max(30, Math.min(90, Math.round(totalMinutes / 7 / 15) * 15));

    const tasks: StudyTask[] = [
      {
        id: `plan-${Date.now()}-0`,
        day: days[0],
        title: `Strengthen ${topics[0]} fundamentals (${params.targetRole})`,
        topic: topics[0],
        category: 'Technical',
        durationMinutes: perBlock,
        priority: 'High',
        completed: false,
      },
      {
        id: `plan-${Date.now()}-1`,
        day: days[1],
        title: `Practice 4 ${params.difficulty} ${params.targetRole} questions`,
        topic: params.targetRole,
        category: 'Practice',
        durationMinutes: perBlock,
        priority: 'High',
        completed: false,
      },
      {
        id: `plan-${Date.now()}-2`,
        day: days[2],
        title: `Deep-dive revision: ${topics[1 % topics.length]}`,
        topic: topics[1 % topics.length],
        category: 'Technical',
        durationMinutes: perBlock,
        priority: 'High',
        completed: false,
      },
      {
        id: `plan-${Date.now()}-3`,
        day: days[3],
        title: `Draft 3 STAR behavioral stories from ${params.degreeTrack} projects`,
        topic: 'HR Behavioral',
        category: 'HR',
        durationMinutes: 45,
        priority: 'Medium',
        completed: false,
      },
      {
        id: `plan-${Date.now()}-4`,
        day: days[4],
        title: `Complete timed ${params.targetRole} Technical Mock Round`,
        topic: 'Mock Interview',
        category: 'Mock',
        durationMinutes: perBlock,
        priority: 'High',
        completed: false,
      },
      {
        id: `plan-${Date.now()}-5`,
        day: days[5],
        title: `Review weak concepts: ${topics[2 % topics.length]}`,
        topic: topics[2 % topics.length],
        category: 'Practice',
        durationMinutes: 45,
        priority: 'Medium',
        completed: false,
      },
      {
        id: `plan-${Date.now()}-6`,
        day: days[6],
        title: 'Weekly progress audit & resume bullet polish',
        topic: 'Weekly Review',
        category: 'Technical',
        durationMinutes: 45,
        priority: 'Low',
        completed: false,
      },
    ];

    return { tasks, aiProvider: 'local-fallback' };
  }

  const items = await generateStructuredJson<
    Array<{
      day: string;
      title: string;
      topic: string;
      category: string;
      durationMinutes: number;
      priority: string;
    }>
  >({
    contents: `Design a practical 7-day (Monday to Sunday) campus placement study plan for a ${params.degreeTrack} student targeting a ${params.difficulty} ${params.targetRole} role.
Target Weekly Study Hours: ${params.weeklyHoursGoal} hours (${Math.round(params.weeklyHoursGoal * 60)} minutes total across the week).
Priority Weak Topics to strengthen: ${params.weakTopics.length > 0 ? params.weakTopics.join(', ') : 'Core DSA, SQL, and Behavioral STAR storytelling'}.
Create 7 to 10 concrete, focused study blocks distributed across Monday through Sunday. Each block should have a realistic duration in minutes (30 to 90), priority (High, Medium, Low), category (Technical, Practice, Mock, HR), and clear action title.`,
    fallbackValue: [],
    responseSchema: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          day: { type: Type.STRING },
          title: { type: Type.STRING },
          topic: { type: Type.STRING },
          category: { type: Type.STRING },
          durationMinutes: { type: Type.INTEGER },
          priority: { type: Type.STRING },
        },
        required: ['day', 'title', 'topic', 'category', 'durationMinutes', 'priority'],
      },
    },
  });

  const tasks: StudyTask[] = items.map((item, idx) => ({
    id: `plan-${Date.now()}-${idx}`,
    day: item.day,
    title: item.title,
    topic: item.topic,
    category: item.category,
    durationMinutes: item.durationMinutes,
    priority: item.priority,
    completed: false,
  }));

  return { tasks, aiProvider: 'gemini' };
}
