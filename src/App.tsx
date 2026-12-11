import { useEffect, useState } from 'react';
import { AuthPages } from './components/AuthPages';
import { LandingPage } from './components/LandingPage';
import { StudentWorkspace } from './components/StudentWorkspace';
import {
  DEFAULT_STUDENT_PROFILE,
  STARTER_MOCK_HISTORY,
  STARTER_QUESTIONS,
  STARTER_RESUME_ANALYSIS,
  STARTER_STUDY_TASKS,
} from './data/starterData';
import {
  createStudyTaskApi,
  deleteStudyTaskApi,
  demoLoginApi,
  fetchWorkspaceApi,
  loginApi,
  logoutApi,
  registerApi,
  replaceStudyTasksApi,
  toggleQuestionMasteredApi,
  updateProfileApi,
  updateStudyTaskApi,
  type WorkspaceResponse,
} from './lib/api';
import type {
  AppRoute,
  MockInterviewRecord,
  PracticeQuestion,
  ResumeAnalysis,
  StudentProfile,
  StudyTask,
  TargetRole,
  WorkspaceTab,
} from './types/planner';

const UI_NAV_KEY = 'ai_interview_planner_nav_v1';

interface UiNavState {
  route: AppRoute;
  activeTab: WorkspaceTab;
}

function loadNavState(): UiNavState {
  try {
    const raw = localStorage.getItem(UI_NAV_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UiNavState>;
      return {
        route: parsed.route || 'landing',
        activeTab: parsed.activeTab || 'overview',
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { route: 'landing', activeTab: 'overview' };
}

interface AppState {
  route: AppRoute;
  activeTab: WorkspaceTab;
  darkMode: boolean;
  isAuthenticated: boolean;
  bootstrapping: boolean;
  profile: StudentProfile;
  resumeAnalysis: ResumeAnalysis | null;
  questions: PracticeQuestion[];
  masteredIds: string[];
  mockHistory: MockInterviewRecord[];
  studyTasks: StudyTask[];
}

export default function App() {
  const initialNav = loadNavState();
  const [state, setState] = useState<AppState>({
    route: initialNav.route,
    activeTab: initialNav.activeTab,
    darkMode: false,
    isAuthenticated: false,
    bootstrapping: true,
    profile: DEFAULT_STUDENT_PROFILE,
    resumeAnalysis: STARTER_RESUME_ANALYSIS,
    questions: STARTER_QUESTIONS,
    masteredIds: ['q-py-1', 'q-swe-1'],
    mockHistory: STARTER_MOCK_HISTORY,
    studyTasks: STARTER_STUDY_TASKS,
  });

  const applyWorkspace = (
    workspace: WorkspaceResponse,
    route: AppRoute = 'dashboard',
    tab?: WorkspaceTab
  ) => {
    setState((prev) => ({
      ...prev,
      route,
      activeTab: tab || prev.activeTab,
      isAuthenticated: true,
      bootstrapping: false,
      darkMode: workspace.darkMode,
      profile: workspace.profile,
      resumeAnalysis: workspace.resumeAnalysis,
      questions: workspace.questions,
      masteredIds: workspace.masteredIds,
      mockHistory: workspace.mockHistory,
      studyTasks: workspace.studyTasks,
    }));
  };

  useEffect(() => {
    try {
      localStorage.setItem(
        UI_NAV_KEY,
        JSON.stringify({ route: state.route, activeTab: state.activeTab })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [state.route, state.activeTab]);

  useEffect(() => {
    let cancelled = false;
    fetchWorkspaceApi()
      .then((workspace) => {
        if (cancelled) return;
        setState((prev) => ({
          ...prev,
          isAuthenticated: true,
          bootstrapping: false,
          darkMode: workspace.darkMode,
          profile: workspace.profile,
          resumeAnalysis: workspace.resumeAnalysis,
          questions: workspace.questions,
          masteredIds: workspace.masteredIds,
          mockHistory: workspace.mockHistory,
          studyTasks: workspace.studyTasks,
        }));
      })
      .catch(() => {
        if (cancelled) return;
        setState((prev) => ({
          ...prev,
          isAuthenticated: false,
          bootstrapping: false,
          route: prev.route === 'dashboard' ? 'login' : prev.route,
        }));
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (state.darkMode && state.route === 'dashboard') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.darkMode, state.route]);

  const handleNavigate = async (route: AppRoute, tab?: WorkspaceTab) => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (route === 'dashboard' && !state.isAuthenticated) {
      try {
        const { workspace } = await demoLoginApi();
        applyWorkspace(workspace, 'dashboard', tab || 'overview');
      } catch {
        setState((prev) => ({ ...prev, route: 'login' }));
      }
      return;
    }

    setState((prev) => ({
      ...prev,
      route,
      activeTab: tab || prev.activeTab,
    }));
  };

  const handleLogin = async (email: string, password: string) => {
    try {
      const { workspace } = await loginApi(email, password);
      applyWorkspace(workspace, 'dashboard', 'overview');
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to sign in.',
      };
    }
  };

  const handleRegister = async (
    payload: Omit<StudentProfile, 'id'> & { password: string }
  ) => {
    try {
      const { workspace } = await registerApi(payload);
      applyWorkspace(workspace, 'dashboard', 'overview');
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Registration failed.',
      };
    }
  };

  const handleDemoLogin = async () => {
    const { workspace } = await demoLoginApi();
    applyWorkspace(workspace, 'dashboard', 'overview');
  };

  const handleSignOut = async () => {
    try {
      await logoutApi();
    } catch {
      // Clear local auth state even if network call fails
    }
    setState((prev) => ({
      ...prev,
      isAuthenticated: false,
      route: 'landing',
      darkMode: false,
    }));
  };

  const handleUpdateProfile = async (
    updates: Partial<
      Pick<
        StudentProfile,
        | 'fullName'
        | 'degreeTrack'
        | 'college'
        | 'graduationYear'
        | 'targetRole'
        | 'difficulty'
        | 'weeklyHoursGoal'
      > & { darkMode: boolean }
    >
  ) => {
    const res = await updateProfileApi(updates);
    setState((prev) => ({
      ...prev,
      profile: res.profile,
      darkMode: res.darkMode,
    }));
  };

  const handleToggleDarkMode = () => {
    const nextDark = !state.darkMode;
    setState((prev) => ({ ...prev, darkMode: nextDark }));
    updateProfileApi({ darkMode: nextDark }).catch(() => {
      // Ignore transient error; UI updated optimistically
    });
  };

  const handleToggleMastered = async (id: string) => {
    setState((prev) => ({
      ...prev,
      masteredIds: prev.masteredIds.includes(id)
        ? prev.masteredIds.filter((x) => x !== id)
        : [...prev.masteredIds, id],
    }));
    try {
      const res = await toggleQuestionMasteredApi(id);
      setState((prev) => ({ ...prev, masteredIds: res.masteredIds }));
    } catch {
      // Revert if server call failed
      const workspace = await fetchWorkspaceApi().catch(() => null);
      if (workspace) {
        setState((prev) => ({ ...prev, masteredIds: workspace.masteredIds }));
      }
    }
  };

  const handleToggleTask = async (id: string) => {
    const target = state.studyTasks.find((t) => t.id === id);
    if (!target) return;
    const nextCompleted = !target.completed;
    setState((prev) => ({
      ...prev,
      studyTasks: prev.studyTasks.map((t) =>
        t.id === id ? { ...t, completed: nextCompleted } : t
      ),
    }));
    try {
      await updateStudyTaskApi(id, { completed: nextCompleted });
    } catch {
      setState((prev) => ({
        ...prev,
        studyTasks: prev.studyTasks.map((t) =>
          t.id === id ? { ...t, completed: !nextCompleted } : t
        ),
      }));
    }
  };

  const handleAddTask = async (task: StudyTask) => {
    setState((prev) => ({ ...prev, studyTasks: [...prev.studyTasks, task] }));
    try {
      const created = await createStudyTaskApi(task);
      setState((prev) => ({
        ...prev,
        studyTasks: prev.studyTasks.map((t) => (t.id === task.id ? created : t)),
      }));
    } catch {
      setState((prev) => ({
        ...prev,
        studyTasks: prev.studyTasks.filter((t) => t.id !== task.id),
      }));
    }
  };

  const handleDeleteTask = async (id: string) => {
    const previous = state.studyTasks;
    setState((prev) => ({
      ...prev,
      studyTasks: prev.studyTasks.filter((t) => t.id !== id),
    }));
    try {
      await deleteStudyTaskApi(id);
    } catch {
      setState((prev) => ({ ...prev, studyTasks: previous }));
    }
  };

  const handleReplaceTasks = async (studyTasks: StudyTask[]) => {
    setState((prev) => ({ ...prev, studyTasks }));
    try {
      const saved = await replaceStudyTasksApi(studyTasks);
      setState((prev) => ({ ...prev, studyTasks: saved }));
    } catch {
      // Keep UI state if offline
    }
  };

  if (state.bootstrapping && state.route === 'dashboard') {
    return (
      <div className="min-h-screen bg-light-surface text-light-on-surface flex items-center justify-center">
        <p className="font-body text-body-md text-light-on-surface-variant">
          Loading your workspace...
        </p>
      </div>
    );
  }

  if (state.route === 'login' || state.route === 'register') {
    return (
      <AuthPages
        mode={state.route}
        onNavigate={handleNavigate}
        onLogin={handleLogin}
        onRegister={handleRegister}
        onDemoLogin={handleDemoLogin}
      />
    );
  }

  if (state.route === 'dashboard') {
    return (
      <StudentWorkspace
        profile={state.profile}
        activeTab={state.activeTab}
        darkMode={state.darkMode}
        resumeAnalysis={state.resumeAnalysis}
        questions={state.questions}
        masteredIds={state.masteredIds}
        mockHistory={state.mockHistory}
        studyTasks={state.studyTasks}
        onSwitchTab={(tab) => setState((prev) => ({ ...prev, activeTab: tab }))}
        onNavigate={handleNavigate}
        onToggleDarkMode={handleToggleDarkMode}
        onUpdateTargetRole={(targetRole: TargetRole) => {
          handleUpdateProfile({ targetRole }).catch(() => {});
        }}
        onUpdateProfile={handleUpdateProfile}
        onAnalysisComplete={(resumeAnalysis) =>
          setState((prev) => ({ ...prev, resumeAnalysis }))
        }
        onAddQuestions={(items) =>
          setState((prev) => ({ ...prev, questions: [...items, ...prev.questions] }))
        }
        onToggleMastered={handleToggleMastered}
        onSaveMockSession={(record) =>
          setState((prev) => ({
            ...prev,
            mockHistory: [record, ...prev.mockHistory],
          }))
        }
        onToggleTask={handleToggleTask}
        onAddTask={handleAddTask}
        onDeleteTask={handleDeleteTask}
        onReplaceTasks={handleReplaceTasks}
        onSignOut={handleSignOut}
      />
    );
  }

  return (
    <LandingPage
      onNavigate={handleNavigate}
      isAuthenticated={state.isAuthenticated}
    />
  );
}
