import type { Express } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  analyzeResumeWithAi,
  evaluateMockInterviewWithAi,
  evaluatePracticeAnswerWithAi,
  formatGeminiError,
  generateQuestionsWithAi,
  generateStudyPlanWithAi,
  getActiveModelName,
  resolveGeminiApiKey,
  startMockInterviewWithAi,
} from './ai';
import { attachAuthMiddleware, createAuthRouter, requireAuth, type AuthenticatedRequest } from './auth';
import {
  createStudyTask,
  deleteStudyTask,
  getMasteredIds,
  getWorkspaceForUser,
  listMockInterviews,
  listQuestionsForUser,
  listResumeHistory,
  listStudyTasks,
  replaceStudyTasks,
  saveGeneratedQuestions,
  saveMockInterview,
  savePracticeFeedback,
  saveResumeAnalysis,
  toStudentProfile,
  toggleQuestionMastered,
  updateStudyTask,
  updateUserProfile,
} from './db';
import type {
  DegreeTrack,
  DifficultyLevel,
  MockInterviewRecord,
  ResumeAnalysis,
  RoundType,
  StudyTask,
  TargetRole,
} from '../src/types/planner';

export function registerApiRoutes(app: Express, db: DatabaseSync): void {
  app.use(attachAuthMiddleware(db));

  app.get('/api/health', (_req, res) => {
    const hasKey = Boolean(resolveGeminiApiKey());
    res.json({
      status: 'ok',
      hasKey,
      aiMode: hasKey ? 'gemini' : 'local-fallback',
      model: getActiveModelName(),
      db: 'sqlite',
    });
  });

  // Auth routes
  app.use('/api/auth', createAuthRouter(db));

  // Workspace bootstrap & Profile
  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res) => {
    const workspace = getWorkspaceForUser(db, req.user!.id);
    if (!workspace) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    res.json(workspace);
  });

  app.patch('/api/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const updates = (req.body || {}) as Partial<{
      fullName: string;
      degreeTrack: DegreeTrack;
      college: string;
      graduationYear: string;
      targetRole: TargetRole;
      difficulty: DifficultyLevel;
      weeklyHoursGoal: number;
      darkMode: boolean;
    }>;

    const updated = updateUserProfile(db, req.user!.id, updates);
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    res.json({
      profile: toStudentProfile(updated),
      darkMode: Boolean(updated.dark_mode),
    });
  });

  // 1. AI Resume Analyzer (persists to DB when authenticated)
  app.post('/api/resume/analyze', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { pdfBase64, fileName, resumeText } = (req.body || {}) as {
        pdfBase64?: string;
        fileName?: string;
        resumeText?: string;
      };

      if (!pdfBase64 && (!resumeText || !resumeText.trim())) {
        res.status(400).json({ error: 'Please upload a PDF resume or paste your resume text.' });
        return;
      }

      const result = await analyzeResumeWithAi({ pdfBase64, fileName, resumeText });
      const { aiProvider, ...analysisCore } = result;
      const savedAnalysis: ResumeAnalysis = {
        ...analysisCore,
        fileName: fileName || (pdfBase64 ? 'Resume.pdf' : 'Pasted_Resume.txt'),
        analyzedAt: new Date().toISOString(),
      };

      saveResumeAnalysis(db, req.user!.id, savedAnalysis);
      res.json({ ...savedAnalysis, aiProvider });
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/resume/history', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ history: listResumeHistory(db, req.user!.id) });
  });

  // 2. Practice Questions (bank + AI generation + answer feedback + mastery toggle)
  app.get('/api/questions', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      questions: listQuestionsForUser(db, req.user!.id),
      masteredIds: getMasteredIds(db, req.user!.id),
    });
  });

  app.post('/api/questions/generate', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        role = 'Software Engineer',
        difficulty = 'Fresher',
        roundType = 'Technical',
        resumeSkills,
        count = 4,
      } = (req.body || {}) as {
        role?: string;
        difficulty?: string;
        roundType?: string;
        resumeSkills?: string[];
        count?: number;
      };

      const { questions, aiProvider } = await generateQuestionsWithAi({
        role,
        difficulty,
        roundType,
        resumeSkills,
        count,
      });

      saveGeneratedQuestions(db, req.user!.id, questions);
      res.json({ questions, aiProvider });
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/questions/feedback', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { questionId, questionPrompt, modelAnswer, userAnswer, role, difficulty } =
        (req.body || {}) as {
          questionId?: string;
          questionPrompt: string;
          modelAnswer: string;
          userAnswer: string;
          role: string;
          difficulty: string;
        };

      if (!userAnswer || userAnswer.trim().length < 5) {
        res.status(400).json({ error: 'Please write an answer before requesting feedback.' });
        return;
      }

      const result = await evaluatePracticeAnswerWithAi({
        questionPrompt,
        modelAnswer,
        userAnswer,
        role,
        difficulty,
      });

      const { aiProvider, ...feedback } = result;
      if (questionId) {
        savePracticeFeedback(db, req.user!.id, questionId, userAnswer, feedback);
      }

      res.json({ ...feedback, aiProvider });
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/questions/:id/mastered', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const questionId = String(req.params.id);
      const result = toggleQuestionMastered(db, req.user!.id, questionId);
      res.json(result);
    } catch (error) {
      res.status(404).json({
        error: error instanceof Error ? error.message : 'Question not found.',
      });
    }
  });

  // 3. Mock Interview (start, evaluate & persist, history)
  app.post('/api/interview/start', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        role = 'Software Engineer',
        difficulty = 'Fresher',
        roundType = 'Technical',
        questionCount = 3,
        resumeSkills,
      } = (req.body || {}) as {
        role?: string;
        difficulty?: string;
        roundType?: string;
        questionCount?: number;
        resumeSkills?: string[];
      };

      const { questions, aiProvider } = await startMockInterviewWithAi({
        role,
        difficulty,
        roundType,
        questionCount,
        resumeSkills,
      });

      res.json({ questions, aiProvider });
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/interview/evaluate', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        role = 'Software Engineer',
        difficulty = 'Fresher',
        roundType = 'Technical',
        durationSeconds = 180,
        qaPairs,
      } = (req.body || {}) as {
        role: TargetRole;
        difficulty: DifficultyLevel;
        roundType: RoundType;
        durationSeconds?: number;
        qaPairs: Array<{ question: string; topic: string; answer: string }>;
      };

      if (!qaPairs || qaPairs.length === 0) {
        res.status(400).json({ error: 'No interview answers provided for evaluation.' });
        return;
      }

      const result = await evaluateMockInterviewWithAi({
        role,
        difficulty,
        roundType,
        qaPairs,
      });

      const { aiProvider, ...evalCore } = result;
      const record: MockInterviewRecord = {
        id: `mock-${Date.now()}`,
        date: new Date().toISOString(),
        role,
        difficulty,
        roundType,
        durationSeconds: Math.max(15, Number(durationSeconds) || 15),
        ...evalCore,
      };

      saveMockInterview(db, req.user!.id, record);
      res.json({ ...record, aiProvider });
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/interview/history', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ history: listMockInterviews(db, req.user!.id) });
  });

  // 4. Weekly Study Planner (CRUD + AI generate)
  app.get('/api/planner/tasks', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ tasks: listStudyTasks(db, req.user!.id) });
  });

  app.post('/api/planner/tasks', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Partial<StudyTask>;
    if (!body.title || !body.title.trim()) {
      res.status(400).json({ error: 'Task title is required.' });
      return;
    }

    const task: StudyTask = {
      id: body.id || `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      day: body.day || 'Monday',
      title: body.title.trim(),
      topic: body.topic || req.user!.target_role,
      category: body.category || 'Technical',
      durationMinutes: Math.max(15, Math.min(240, Number(body.durationMinutes) || 45)),
      priority: body.priority || 'Medium',
      completed: Boolean(body.completed),
    };

    const created = createStudyTask(db, req.user!.id, task);
    res.status(201).json({ task: created });
  });

  app.patch('/api/planner/tasks/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const taskId = String(req.params.id);
    const updates = (req.body || {}) as Partial<Omit<StudyTask, 'id'>>;
    const updated = updateStudyTask(db, req.user!.id, taskId, updates);
    if (!updated) {
      res.status(404).json({ error: 'Study task not found.' });
      return;
    }
    res.json({ task: updated });
  });

  app.delete('/api/planner/tasks/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const taskId = String(req.params.id);
    const deleted = deleteStudyTask(db, req.user!.id, taskId);
    if (!deleted) {
      res.status(404).json({ error: 'Study task not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.put('/api/planner/tasks/bulk', requireAuth, (req: AuthenticatedRequest, res) => {
    const { tasks } = (req.body || {}) as { tasks?: StudyTask[] };
    if (!Array.isArray(tasks)) {
      res.status(400).json({ error: 'tasks array is required.' });
      return;
    }
    const saved = replaceStudyTasks(db, req.user!.id, tasks);
    res.json({ tasks: saved });
  });

  app.post('/api/planner/generate', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        targetRole = req.user!.target_role,
        difficulty = req.user!.difficulty,
        weakTopics = [],
        weeklyHoursGoal = req.user!.weekly_hours_goal,
        degreeTrack = req.user!.degree_track,
      } = (req.body || {}) as {
        targetRole?: string;
        difficulty?: string;
        weakTopics?: string[];
        weeklyHoursGoal?: number;
        degreeTrack?: string;
      };

      const { tasks, aiProvider } = await generateStudyPlanWithAi({
        targetRole,
        difficulty,
        weakTopics,
        weeklyHoursGoal,
        degreeTrack,
      });

      const saved = replaceStudyTasks(db, req.user!.id, tasks);
      res.json({ tasks: saved, aiProvider });
    } catch (error) {
      const { status, message } = formatGeminiError(error);
      res.status(status).json({ error: message });
    }
  });
}
