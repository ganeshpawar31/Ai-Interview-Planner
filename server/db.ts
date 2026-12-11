import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_STUDENT_PROFILE,
  STARTER_MOCK_HISTORY,
  STARTER_QUESTIONS,
  STARTER_RESUME_ANALYSIS,
  STARTER_STUDY_TASKS,
} from '../src/data/starterData';
import type {
  DegreeTrack,
  DifficultyLevel,
  MockInterviewRecord,
  PracticeQuestion,
  QuestionFeedback,
  ResumeAnalysis,
  RoundType,
  StudentProfile,
  StudyTask,
  TargetRole,
} from '../src/types/planner';
import { hashPassword } from './security';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  degree_track: DegreeTrack;
  college: string;
  graduation_year: string;
  target_role: TargetRole;
  difficulty: DifficultyLevel;
  weekly_hours_goal: number;
  dark_mode: number;
  is_demo: number;
  created_at: string;
}

export interface WorkspaceSnapshot {
  profile: StudentProfile;
  darkMode: boolean;
  resumeAnalysis: ResumeAnalysis | null;
  questions: PracticeQuestion[];
  masteredIds: string[];
  mockHistory: MockInterviewRecord[];
  studyTasks: StudyTask[];
}

export function toStudentProfile(row: UserRow): StudentProfile {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    degreeTrack: row.degree_track,
    college: row.college,
    graduationYear: row.graduation_year,
    targetRole: row.target_role,
    difficulty: row.difficulty,
    weeklyHoursGoal: row.weekly_hours_goal,
  };
}

export function createDatabase(dbPath?: string): DatabaseSync {
  const resolvedPath =
    dbPath ?? process.env.DATABASE_PATH ?? path.resolve(process.cwd(), 'data', 'app.db');

  if (resolvedPath !== ':memory:') {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(resolvedPath);
  if (resolvedPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      degree_track TEXT NOT NULL DEFAULT 'MCA',
      college TEXT NOT NULL DEFAULT 'Campus Placement Track',
      graduation_year TEXT NOT NULL DEFAULT '2026',
      target_role TEXT NOT NULL DEFAULT 'Software Engineer',
      difficulty TEXT NOT NULL DEFAULT 'Fresher',
      weekly_hours_goal INTEGER NOT NULL DEFAULT 10,
      dark_mode INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS resume_analyses (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      analyzed_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_resume_user_date ON resume_analyses(user_id, analyzed_at DESC);

    CREATE TABLE IF NOT EXISTS practice_questions (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      round_type TEXT NOT NULL,
      topic TEXT NOT NULL,
      prompt TEXT NOT NULL,
      hints_json TEXT NOT NULL,
      model_answer TEXT NOT NULL,
      key_points_json TEXT NOT NULL,
      is_ai_generated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_questions_user ON practice_questions(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS question_progress (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_id TEXT NOT NULL REFERENCES practice_questions(id) ON DELETE CASCADE,
      mastered INTEGER NOT NULL DEFAULT 0,
      last_answer TEXT,
      last_feedback_json TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, question_id)
    );

    CREATE TABLE IF NOT EXISTS mock_interviews (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      role TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      round_type TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL,
      overall_score INTEGER NOT NULL,
      technical_accuracy INTEGER NOT NULL,
      clarity_structure INTEGER NOT NULL,
      completeness INTEGER NOT NULL,
      weak_topics_json TEXT NOT NULL,
      summary_feedback TEXT NOT NULL,
      per_question_feedback_json TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mock_user_date ON mock_interviews(user_id, date DESC);

    CREATE TABLE IF NOT EXISTS study_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      title TEXT NOT NULL,
      topic TEXT NOT NULL,
      category TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      priority TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_user_order ON study_tasks(user_id, sort_order ASC, created_at ASC);
  `);

  seedDefaults(db);
  return db;
}

function seedDefaults(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // Seed global starter question bank
  const insertQuestion = db.prepare(`
    INSERT OR IGNORE INTO practice_questions (
      id, user_id, role, difficulty, round_type, topic, prompt,
      hints_json, model_answer, key_points_json, is_ai_generated, created_at
    ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);

  for (const q of STARTER_QUESTIONS) {
    insertQuestion.run(
      q.id,
      q.role,
      q.difficulty,
      q.roundType,
      q.topic,
      q.prompt,
      JSON.stringify(q.hints),
      q.modelAnswer,
      JSON.stringify(q.keyPoints),
      now
    );
  }

  // Seed default demo user once
  const existingDemo = db
    .prepare('SELECT id FROM users WHERE id = ? OR email = ?')
    .get(DEFAULT_STUDENT_PROFILE.id, DEFAULT_STUDENT_PROFILE.email) as { id: string } | undefined;

  if (!existingDemo) {
    db.prepare(`
      INSERT INTO users (
        id, email, password_hash, full_name, degree_track, college,
        graduation_year, target_role, difficulty, weekly_hours_goal, dark_mode, is_demo, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)
    `).run(
      DEFAULT_STUDENT_PROFILE.id,
      DEFAULT_STUDENT_PROFILE.email,
      hashPassword('password123'),
      DEFAULT_STUDENT_PROFILE.fullName,
      DEFAULT_STUDENT_PROFILE.degreeTrack,
      DEFAULT_STUDENT_PROFILE.college,
      DEFAULT_STUDENT_PROFILE.graduationYear,
      DEFAULT_STUDENT_PROFILE.targetRole,
      DEFAULT_STUDENT_PROFILE.difficulty,
      DEFAULT_STUDENT_PROFILE.weeklyHoursGoal,
      now
    );

    saveResumeAnalysis(db, DEFAULT_STUDENT_PROFILE.id, STARTER_RESUME_ANALYSIS);

    for (const qId of ['q-py-1', 'q-swe-1']) {
      db.prepare(`
        INSERT OR IGNORE INTO question_progress (user_id, question_id, mastered, updated_at)
        VALUES (?, ?, 1, ?)
      `).run(DEFAULT_STUDENT_PROFILE.id, qId, now);
    }

    for (const record of STARTER_MOCK_HISTORY) {
      saveMockInterview(db, DEFAULT_STUDENT_PROFILE.id, record);
    }

    replaceStudyTasks(db, DEFAULT_STUDENT_PROFILE.id, STARTER_STUDY_TASKS);
  }
}

export function seedNewUserTasks(db: DatabaseSync, userId: string, targetRole: TargetRole): void {
  const starterForUser: StudyTask[] = [
    {
      id: `task-${Date.now()}-1`,
      day: 'Monday',
      title: `Review core ${targetRole} fundamentals & data structures`,
      topic: targetRole,
      category: 'Technical',
      durationMinutes: 60,
      priority: 'High',
      completed: false,
    },
    {
      id: `task-${Date.now()}-2`,
      day: 'Wednesday',
      title: 'Practice 4 role-based technical questions with AI feedback',
      topic: 'Question Practice',
      category: 'Practice',
      durationMinutes: 45,
      priority: 'Medium',
      completed: false,
    },
    {
      id: `task-${Date.now()}-3`,
      day: 'Friday',
      title: 'Complete a 3-question timed mock interview',
      topic: 'Mock Interview',
      category: 'Mock',
      durationMinutes: 45,
      priority: 'High',
      completed: false,
    },
  ];
  replaceStudyTasks(db, userId, starterForUser);
}

export function getUserById(db: DatabaseSync, userId: string): UserRow | null {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  return row ?? null;
}

export function getUserByEmail(db: DatabaseSync, email: string): UserRow | null {
  const row = db
    .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE')
    .get(email.trim()) as UserRow | undefined;
  return row ?? null;
}

export function getDemoUser(db: DatabaseSync): UserRow | null {
  const row = db
    .prepare('SELECT * FROM users WHERE is_demo = 1 ORDER BY created_at ASC LIMIT 1')
    .get() as UserRow | undefined;
  return row ?? null;
}

export function createUser(
  db: DatabaseSync,
  payload: {
    email: string;
    password: string;
    fullName: string;
    degreeTrack: DegreeTrack;
    college: string;
    graduationYear: string;
    targetRole: TargetRole;
    difficulty: DifficultyLevel;
    weeklyHoursGoal: number;
  }
): UserRow {
  const id = `student-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO users (
      id, email, password_hash, full_name, degree_track, college,
      graduation_year, target_role, difficulty, weekly_hours_goal, dark_mode, is_demo, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
  `).run(
    id,
    payload.email.trim().toLowerCase(),
    hashPassword(payload.password),
    payload.fullName.trim(),
    payload.degreeTrack,
    payload.college.trim(),
    payload.graduationYear.trim(),
    payload.targetRole,
    payload.difficulty,
    payload.weeklyHoursGoal,
    now
  );

  seedNewUserTasks(db, id, payload.targetRole);
  return getUserById(db, id)!;
}

export function updateUserProfile(
  db: DatabaseSync,
  userId: string,
  updates: Partial<{
    fullName: string;
    degreeTrack: DegreeTrack;
    college: string;
    graduationYear: string;
    targetRole: TargetRole;
    difficulty: DifficultyLevel;
    weeklyHoursGoal: number;
    darkMode: boolean;
  }>
): UserRow | null {
  const current = getUserById(db, userId);
  if (!current) return null;

  const nextFullName = updates.fullName?.trim() || current.full_name;
  const nextDegree = updates.degreeTrack || current.degree_track;
  const nextCollege = updates.college?.trim() || current.college;
  const nextGrad = updates.graduationYear?.trim() || current.graduation_year;
  const nextRole = updates.targetRole || current.target_role;
  const nextDiff = updates.difficulty || current.difficulty;
  const nextHours =
    typeof updates.weeklyHoursGoal === 'number' && Number.isFinite(updates.weeklyHoursGoal)
      ? Math.max(1, Math.min(60, Math.round(updates.weeklyHoursGoal)))
      : current.weekly_hours_goal;
  const nextDark =
    typeof updates.darkMode === 'boolean' ? (updates.darkMode ? 1 : 0) : current.dark_mode;

  db.prepare(`
    UPDATE users
    SET full_name = ?, degree_track = ?, college = ?, graduation_year = ?,
        target_role = ?, difficulty = ?, weekly_hours_goal = ?, dark_mode = ?
    WHERE id = ?
  `).run(
    nextFullName,
    nextDegree,
    nextCollege,
    nextGrad,
    nextRole,
    nextDiff,
    nextHours,
    nextDark,
    userId
  );

  return getUserById(db, userId);
}

export function saveResumeAnalysis(
  db: DatabaseSync,
  userId: string,
  analysis: ResumeAnalysis
): ResumeAnalysis {
  const id = `res-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  db.prepare(`
    INSERT INTO resume_analyses (id, user_id, file_name, analyzed_at, payload_json)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, userId, analysis.fileName, analysis.analyzedAt, JSON.stringify(analysis));
  return analysis;
}

export function getLatestResumeAnalysis(db: DatabaseSync, userId: string): ResumeAnalysis | null {
  const row = db
    .prepare(
      'SELECT payload_json FROM resume_analyses WHERE user_id = ? ORDER BY analyzed_at DESC LIMIT 1'
    )
    .get(userId) as { payload_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.payload_json) as ResumeAnalysis;
  } catch {
    return null;
  }
}

export function listResumeHistory(
  db: DatabaseSync,
  userId: string
): Array<ResumeAnalysis & { id: string }> {
  const rows = db
    .prepare(
      'SELECT id, payload_json FROM resume_analyses WHERE user_id = ? ORDER BY analyzed_at DESC LIMIT 20'
    )
    .all(userId) as Array<{ id: string; payload_json: string }>;
  return rows.map((r) => ({
    id: r.id,
    ...(JSON.parse(r.payload_json) as ResumeAnalysis),
  }));
}

export function listQuestionsForUser(db: DatabaseSync, userId: string): PracticeQuestion[] {
  const rows = db
    .prepare(`
      SELECT id, role, difficulty, round_type, topic, prompt, hints_json, model_answer, key_points_json, is_ai_generated
      FROM practice_questions
      WHERE user_id = ? OR user_id IS NULL
      ORDER BY CASE WHEN user_id IS NOT NULL THEN 0 ELSE 1 END ASC, created_at DESC
    `)
    .all(userId) as Array<{
    id: string;
    role: string;
    difficulty: string;
    round_type: string;
    topic: string;
    prompt: string;
    hints_json: string;
    model_answer: string;
    key_points_json: string;
    is_ai_generated: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    difficulty: r.difficulty,
    roundType: r.round_type,
    topic: r.topic,
    prompt: r.prompt,
    hints: JSON.parse(r.hints_json) as string[],
    modelAnswer: r.model_answer,
    keyPoints: JSON.parse(r.key_points_json) as string[],
    isAiGenerated: Boolean(r.is_ai_generated),
  }));
}

export function saveGeneratedQuestions(
  db: DatabaseSync,
  userId: string,
  questions: PracticeQuestion[]
): PracticeQuestion[] {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO practice_questions (
      id, user_id, role, difficulty, round_type, topic, prompt,
      hints_json, model_answer, key_points_json, is_ai_generated, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  for (const q of questions) {
    stmt.run(
      q.id,
      userId,
      q.role,
      q.difficulty,
      q.roundType,
      q.topic,
      q.prompt,
      JSON.stringify(q.hints),
      q.modelAnswer,
      JSON.stringify(q.keyPoints),
      now
    );
  }
  return questions;
}

export function getMasteredIds(db: DatabaseSync, userId: string): string[] {
  const rows = db
    .prepare('SELECT question_id FROM question_progress WHERE user_id = ? AND mastered = 1')
    .all(userId) as Array<{ question_id: string }>;
  return rows.map((r) => r.question_id);
}

export function toggleQuestionMastered(
  db: DatabaseSync,
  userId: string,
  questionId: string
): { mastered: boolean; masteredIds: string[] } {
  const existingQuestion = db
    .prepare('SELECT id FROM practice_questions WHERE id = ? AND (user_id = ? OR user_id IS NULL)')
    .get(questionId, userId) as { id: string } | undefined;

  if (!existingQuestion) {
    throw new Error('Question not found.');
  }

  const current = db
    .prepare('SELECT mastered FROM question_progress WHERE user_id = ? AND question_id = ?')
    .get(userId, questionId) as { mastered: number } | undefined;

  const nextMastered = current ? (current.mastered ? 0 : 1) : 1;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO question_progress (user_id, question_id, mastered, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, question_id) DO UPDATE SET
      mastered = excluded.mastered,
      updated_at = excluded.updated_at
  `).run(userId, questionId, nextMastered, now);

  return {
    mastered: Boolean(nextMastered),
    masteredIds: getMasteredIds(db, userId),
  };
}

export function savePracticeFeedback(
  db: DatabaseSync,
  userId: string,
  questionId: string,
  userAnswer: string,
  feedback: QuestionFeedback
): void {
  const existingQuestion = db
    .prepare('SELECT id FROM practice_questions WHERE id = ? AND (user_id = ? OR user_id IS NULL)')
    .get(questionId, userId) as { id: string } | undefined;
  if (!existingQuestion) return;

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO question_progress (user_id, question_id, mastered, last_answer, last_feedback_json, updated_at)
    VALUES (?, ?, 0, ?, ?, ?)
    ON CONFLICT(user_id, question_id) DO UPDATE SET
      last_answer = excluded.last_answer,
      last_feedback_json = excluded.last_feedback_json,
      updated_at = excluded.updated_at
  `).run(userId, questionId, userAnswer, JSON.stringify(feedback), now);
}

export function saveMockInterview(
  db: DatabaseSync,
  userId: string,
  record: MockInterviewRecord
): MockInterviewRecord {
  db.prepare(`
    INSERT OR REPLACE INTO mock_interviews (
      id, user_id, date, role, difficulty, round_type, duration_seconds,
      overall_score, technical_accuracy, clarity_structure, completeness,
      weak_topics_json, summary_feedback, per_question_feedback_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.id,
    userId,
    record.date,
    record.role,
    record.difficulty,
    record.roundType,
    record.durationSeconds,
    record.overallScore,
    record.technicalAccuracy,
    record.clarityStructure,
    record.completeness,
    JSON.stringify(record.weakTopics),
    record.summaryFeedback,
    JSON.stringify(record.perQuestionFeedback)
  );
  return record;
}

export function listMockInterviews(db: DatabaseSync, userId: string): MockInterviewRecord[] {
  const rows = db
    .prepare('SELECT * FROM mock_interviews WHERE user_id = ? ORDER BY date DESC')
    .all(userId) as Array<{
    id: string;
    date: string;
    role: TargetRole;
    difficulty: DifficultyLevel;
    round_type: RoundType;
    duration_seconds: number;
    overall_score: number;
    technical_accuracy: number;
    clarity_structure: number;
    completeness: number;
    weak_topics_json: string;
    summary_feedback: string;
    per_question_feedback_json: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    date: r.date,
    role: r.role,
    difficulty: r.difficulty,
    roundType: r.round_type,
    durationSeconds: r.duration_seconds,
    overallScore: r.overall_score,
    technicalAccuracy: r.technical_accuracy,
    clarityStructure: r.clarity_structure,
    completeness: r.completeness,
    weakTopics: JSON.parse(r.weak_topics_json),
    summaryFeedback: r.summary_feedback,
    perQuestionFeedback: JSON.parse(r.per_question_feedback_json),
  }));
}

export function listStudyTasks(db: DatabaseSync, userId: string): StudyTask[] {
  const rows = db
    .prepare(`
      SELECT id, day, title, topic, category, duration_minutes, priority, completed
      FROM study_tasks
      WHERE user_id = ?
      ORDER BY sort_order ASC, created_at ASC
    `)
    .all(userId) as Array<{
    id: string;
    day: string;
    title: string;
    topic: string;
    category: string;
    duration_minutes: number;
    priority: string;
    completed: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    day: r.day,
    title: r.title,
    topic: r.topic,
    category: r.category,
    durationMinutes: r.duration_minutes,
    priority: r.priority,
    completed: Boolean(r.completed),
  }));
}

export function createStudyTask(db: DatabaseSync, userId: string, task: StudyTask): StudyTask {
  const maxOrderRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM study_tasks WHERE user_id = ?')
    .get(userId) as { max_order: number };
  const nextOrder = (maxOrderRow?.max_order ?? -1) + 1;

  db.prepare(`
    INSERT INTO study_tasks (
      id, user_id, day, title, topic, category, duration_minutes, priority, completed, sort_order, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    task.id,
    userId,
    task.day,
    task.title,
    task.topic,
    task.category,
    task.durationMinutes,
    task.priority,
    task.completed ? 1 : 0,
    nextOrder,
    new Date().toISOString()
  );

  return task;
}

export function updateStudyTask(
  db: DatabaseSync,
  userId: string,
  taskId: string,
  updates: Partial<Omit<StudyTask, 'id'>>
): StudyTask | null {
  const existing = db
    .prepare('SELECT * FROM study_tasks WHERE id = ? AND user_id = ?')
    .get(taskId, userId) as
    | {
        id: string;
        day: string;
        title: string;
        topic: string;
        category: string;
        duration_minutes: number;
        priority: string;
        completed: number;
      }
    | undefined;

  if (!existing) return null;

  const next: StudyTask = {
    id: existing.id,
    day: updates.day ?? existing.day,
    title: updates.title ?? existing.title,
    topic: updates.topic ?? existing.topic,
    category: updates.category ?? existing.category,
    durationMinutes: updates.durationMinutes ?? existing.duration_minutes,
    priority: updates.priority ?? existing.priority,
    completed: updates.completed !== undefined ? updates.completed : Boolean(existing.completed),
  };

  db.prepare(`
    UPDATE study_tasks
    SET day = ?, title = ?, topic = ?, category = ?, duration_minutes = ?, priority = ?, completed = ?
    WHERE id = ? AND user_id = ?
  `).run(
    next.day,
    next.title,
    next.topic,
    next.category,
    next.durationMinutes,
    next.priority,
    next.completed ? 1 : 0,
    taskId,
    userId
  );

  return next;
}

export function deleteStudyTask(db: DatabaseSync, userId: string, taskId: string): boolean {
  const result = db
    .prepare('DELETE FROM study_tasks WHERE id = ? AND user_id = ?')
    .run(taskId, userId);
  return Number(result.changes) > 0;
}

export function replaceStudyTasks(
  db: DatabaseSync,
  userId: string,
  tasks: StudyTask[]
): StudyTask[] {
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM study_tasks WHERE user_id = ?').run(userId);
    const insert = db.prepare(`
      INSERT INTO study_tasks (
        id, user_id, day, title, topic, category, duration_minutes, priority, completed, sort_order, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    tasks.forEach((task, index) => {
      insert.run(
        task.id,
        userId,
        task.day,
        task.title,
        task.topic,
        task.category,
        task.durationMinutes,
        task.priority,
        task.completed ? 1 : 0,
        index,
        now
      );
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return listStudyTasks(db, userId);
}

export function getWorkspaceForUser(db: DatabaseSync, userId: string): WorkspaceSnapshot | null {
  const user = getUserById(db, userId);
  if (!user) return null;

  return {
    profile: toStudentProfile(user),
    darkMode: Boolean(user.dark_mode),
    resumeAnalysis: getLatestResumeAnalysis(db, userId),
    questions: listQuestionsForUser(db, userId),
    masteredIds: getMasteredIds(db, userId),
    mockHistory: listMockInterviews(db, userId),
    studyTasks: listStudyTasks(db, userId),
  };
}
