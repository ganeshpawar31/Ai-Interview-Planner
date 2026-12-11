import type {
  DegreeTrack,
  DifficultyLevel,
  MockInterviewRecord,
  MockQuestionItem,
  PracticeQuestion,
  QuestionFeedback,
  ResumeAnalysis,
  RoundType,
  StudentProfile,
  StudyTask,
  TargetRole,
} from '../types/planner';

export interface WorkspaceResponse {
  profile: StudentProfile;
  darkMode: boolean;
  resumeAnalysis: ResumeAnalysis | null;
  questions: PracticeQuestion[];
  masteredIds: string[];
  mockHistory: MockInterviewRecord[];
  studyTasks: StudyTask[];
}

export interface HealthResponse {
  status: string;
  hasKey: boolean;
  aiMode: 'gemini' | 'local-fallback';
  model: string;
  db: string;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: {
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function fetchHealthApi(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/api/health');
}

export async function loginApi(
  email: string,
  password: string
): Promise<{ profile: StudentProfile; workspace: WorkspaceResponse }> {
  return requestJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export async function registerApi(
  payload: Omit<StudentProfile, 'id'> & { password: string }
): Promise<{ profile: StudentProfile; workspace: WorkspaceResponse }> {
  return requestJson('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function demoLoginApi(): Promise<{
  profile: StudentProfile;
  workspace: WorkspaceResponse;
}> {
  return requestJson('/api/auth/demo', { method: 'POST' });
}

export async function logoutApi(): Promise<void> {
  await requestJson('/api/auth/logout', { method: 'POST' });
}

export async function fetchWorkspaceApi(): Promise<WorkspaceResponse> {
  return requestJson<WorkspaceResponse>('/api/workspace');
}

export async function updateProfileApi(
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
): Promise<{ profile: StudentProfile; darkMode: boolean }> {
  return requestJson('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

export async function analyzeResumeApi(payload: {
  pdfBase64?: string;
  fileName?: string;
  resumeText?: string;
}): Promise<ResumeAnalysis> {
  return requestJson<ResumeAnalysis>('/api/resume/analyze', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function generateQuestionsApi(payload: {
  role: TargetRole | string;
  difficulty: DifficultyLevel | string;
  roundType: RoundType | string;
  resumeSkills?: string[];
  count?: number;
}): Promise<PracticeQuestion[]> {
  const result = await requestJson<{ questions: PracticeQuestion[] }>('/api/questions/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return result.questions;
}

export async function evaluatePracticeAnswerApi(payload: {
  questionId?: string;
  questionPrompt: string;
  modelAnswer: string;
  userAnswer: string;
  role: string;
  difficulty: string;
}): Promise<QuestionFeedback> {
  return requestJson<QuestionFeedback>('/api/questions/feedback', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function toggleQuestionMasteredApi(
  questionId: string
): Promise<{ mastered: boolean; masteredIds: string[] }> {
  return requestJson(`/api/questions/${encodeURIComponent(questionId)}/mastered`, {
    method: 'POST',
  });
}

export async function startMockInterviewApi(payload: {
  role: TargetRole;
  difficulty: DifficultyLevel;
  roundType: RoundType;
  questionCount: number;
  resumeSkills?: string[];
}): Promise<MockQuestionItem[]> {
  const result = await requestJson<{ questions: MockQuestionItem[] }>('/api/interview/start', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return result.questions;
}

export async function evaluateMockInterviewApi(payload: {
  role: TargetRole;
  difficulty: DifficultyLevel;
  roundType: RoundType;
  durationSeconds: number;
  qaPairs: Array<{ question: string; topic: string; answer: string }>;
}): Promise<MockInterviewRecord> {
  return requestJson<MockInterviewRecord>('/api/interview/evaluate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function createStudyTaskApi(task: StudyTask): Promise<StudyTask> {
  const result = await requestJson<{ task: StudyTask }>('/api/planner/tasks', {
    method: 'POST',
    body: JSON.stringify(task),
  });
  return result.task;
}

export async function updateStudyTaskApi(
  taskId: string,
  updates: Partial<Omit<StudyTask, 'id'>>
): Promise<StudyTask> {
  const result = await requestJson<{ task: StudyTask }>(
    `/api/planner/tasks/${encodeURIComponent(taskId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }
  );
  return result.task;
}

export async function deleteStudyTaskApi(taskId: string): Promise<void> {
  await requestJson(`/api/planner/tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE',
  });
}

export async function replaceStudyTasksApi(tasks: StudyTask[]): Promise<StudyTask[]> {
  const result = await requestJson<{ tasks: StudyTask[] }>('/api/planner/tasks/bulk', {
    method: 'PUT',
    body: JSON.stringify({ tasks }),
  });
  return result.tasks;
}

export async function generateStudyPlanApi(payload: {
  targetRole: TargetRole;
  difficulty: DifficultyLevel;
  weakTopics: string[];
  weeklyHoursGoal: number;
  degreeTrack: string;
}): Promise<StudyTask[]> {
  const result = await requestJson<{ tasks: StudyTask[] }>('/api/planner/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return result.tasks;
}
