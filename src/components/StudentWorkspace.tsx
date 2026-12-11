import { useState, type FormEvent } from 'react';
import { DIFFICULTIES, TARGET_ROLES } from '../data/starterData';
import type {
  AppRoute,
  DegreeTrack,
  DifficultyLevel,
  MockInterviewRecord,
  PracticeQuestion,
  ResumeAnalysis,
  StudentProfile,
  StudyTask,
  TargetRole,
  WorkspaceTab,
} from '../types/planner';
import { DashboardOverview } from './workspace/DashboardOverview';
import { MockInterviewView } from './workspace/MockInterviewView';
import { QuestionPracticeView } from './workspace/QuestionPracticeView';
import { ResumeAnalyzerView } from './workspace/ResumeAnalyzerView';
import { StudyPlannerView } from './workspace/StudyPlannerView';

interface StudentWorkspaceProps {
  profile: StudentProfile;
  activeTab: WorkspaceTab;
  darkMode: boolean;
  resumeAnalysis: ResumeAnalysis | null;
  questions: PracticeQuestion[];
  masteredIds: string[];
  mockHistory: MockInterviewRecord[];
  studyTasks: StudyTask[];
  onSwitchTab: (tab: WorkspaceTab) => void;
  onNavigate: (route: AppRoute) => void;
  onToggleDarkMode: () => void;
  onUpdateTargetRole: (role: TargetRole) => void;
  onUpdateProfile: (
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
      >
    >
  ) => Promise<void>;
  onAnalysisComplete: (analysis: ResumeAnalysis) => void;
  onAddQuestions: (items: PracticeQuestion[]) => void;
  onToggleMastered: (id: string) => void;
  onSaveMockSession: (record: MockInterviewRecord) => void;
  onToggleTask: (id: string) => void;
  onAddTask: (task: StudyTask) => void;
  onDeleteTask: (id: string) => void;
  onReplaceTasks: (tasks: StudyTask[]) => void;
  onSignOut: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string; icon: string }> = [
  { id: 'overview', label: 'Dashboard', icon: 'dashboard' },
  { id: 'resume', label: 'Resume Analyzer', icon: 'description' },
  { id: 'practice', label: 'Question Practice', icon: 'quiz' },
  { id: 'mock', label: 'Mock Interviews', icon: 'record_voice_over' },
  { id: 'planner', label: 'Study Planner', icon: 'monitoring' },
];

export function StudentWorkspace({
  profile,
  activeTab,
  darkMode,
  resumeAnalysis,
  questions,
  masteredIds,
  mockHistory,
  studyTasks,
  onSwitchTab,
  onNavigate,
  onToggleDarkMode,
  onUpdateTargetRole,
  onUpdateProfile,
  onAnalysisComplete,
  onAddQuestions,
  onToggleMastered,
  onSaveMockSession,
  onToggleTask,
  onAddTask,
  onDeleteTask,
  onReplaceTasks,
  onSignOut,
}: StudentWorkspaceProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [editFullName, setEditFullName] = useState(profile.fullName);
  const [editDegree, setEditDegree] = useState<DegreeTrack>(profile.degreeTrack);
  const [editCollege, setEditCollege] = useState(profile.college);
  const [editGradYear, setEditGradYear] = useState(profile.graduationYear);
  const [editRole, setEditRole] = useState<TargetRole>(profile.targetRole);
  const [editDifficulty, setEditDifficulty] = useState<DifficultyLevel>(profile.difficulty);
  const [editWeeklyHours, setEditWeeklyHours] = useState(profile.weeklyHoursGoal);

  const openProfileModal = () => {
    setEditFullName(profile.fullName);
    setEditDegree(profile.degreeTrack);
    setEditCollege(profile.college);
    setEditGradYear(profile.graduationYear);
    setEditRole(profile.targetRole);
    setEditDifficulty(profile.difficulty);
    setEditWeeklyHours(profile.weeklyHoursGoal);
    setProfileModalOpen(true);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await onUpdateProfile({
        fullName: editFullName.trim() || profile.fullName,
        degreeTrack: editDegree,
        college: editCollege.trim() || profile.college,
        graduationYear: editGradYear.trim() || profile.graduationYear,
        targetRole: editRole,
        difficulty: editDifficulty,
        weeklyHoursGoal: Math.max(1, Math.min(60, Number(editWeeklyHours) || 10)),
      });
      setProfileModalOpen(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const resumeSkills = resumeAnalysis
    ? resumeAnalysis.extractedSkills.flatMap((g) => g.items)
    : [];

  const activeNavLabel = NAV_ITEMS.find((item) => item.id === activeTab)?.label || 'Dashboard';

  const handlePlanWeakTopics = (weakTopics: string[]) => {
    const newBlocks: StudyTask[] = weakTopics.slice(0, 3).map((topic, idx) => ({
      id: `weak-${Date.now()}-${idx}`,
      day: ['Wednesday', 'Friday', 'Saturday'][idx % 3],
      title: `Revise & practice: ${topic}`,
      topic,
      category: 'Technical',
      durationMinutes: 60,
      priority: 'High',
      completed: false,
    }));
    onReplaceTasks([...newBlocks, ...studyTasks]);
    onSwitchTab('planner');
  };

  return (
    <div className="min-h-screen bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col justify-between bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-r border-light-outline-variant dark:border-dark-outline-variant">
        <div>
          <div className="h-16 px-gutter-md border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => onNavigate('landing')}
              className="flex items-center gap-gutter-sm cursor-pointer text-left"
            >
              <span className="w-8 h-8 rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary inline-flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  psychology
                </span>
              </span>
              <span className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface whitespace-nowrap">
                AI Interview Planner
              </span>
            </button>
          </div>

          <nav aria-label="Workspace navigation" className="p-gutter-sm flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSwitchTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded font-label text-label-lg transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-light-surface-container-low dark:bg-dark-surface-container-high text-light-primary dark:text-dark-primary'
                      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low/60 dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface'
                  }`}
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Profile Footer */}
        <div className="p-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface truncate">
                {profile.fullName}
              </p>
              <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                {profile.degreeTrack} · {profile.email}
              </p>
            </div>
            <button
              type="button"
              aria-label="Edit student profile"
              onClick={openProfileModal}
              className="p-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-primary cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                edit
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('landing')}
              className="flex-1 px-2.5 py-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant font-label text-label-md hover:text-light-primary cursor-pointer"
            >
              Home
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="flex-1 px-2.5 py-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant font-label text-label-md hover:text-light-error cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-r border-light-outline-variant dark:border-dark-outline-variant flex flex-col justify-between p-gutter-md">
            <div>
              <div className="flex items-center justify-between pb-gutter-md border-b border-light-outline-variant dark:border-dark-outline-variant">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  AI Interview Planner
                </span>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  className="p-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    close
                  </span>
                </button>
              </div>
              <nav className="mt-gutter-md flex flex-col gap-1">
                {NAV_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSwitchTab(item.id);
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded font-label text-label-lg cursor-pointer ${
                      activeTab === item.id
                        ? 'bg-light-surface-container-low dark:bg-dark-surface-container-high text-light-primary dark:text-dark-primary'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </button>
                ))}
              </nav>
            </div>
            <div className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant flex gap-2">
              <button
                type="button"
                onClick={() => onNavigate('landing')}
                className="flex-1 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md"
              >
                Landing Page
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="flex-1 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md"
              >
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Workspace Bar */}
        <header className="sticky top-0 z-20 h-16 px-gutter-md lg:px-gutter-lg bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden w-10 h-10 rounded border border-light-outline-variant dark:border-dark-outline-variant inline-flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                menu
              </span>
            </button>
            <div className="flex items-center gap-2 text-body-md truncate">
              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant hidden sm:inline">
                Student Workspace
              </span>
              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-title text-title-sm text-light-on-surface dark:text-dark-on-surface truncate">
                {activeNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-gutter-sm shrink-0">
            <select
              aria-label="Target role"
              value={profile.targetRole}
              onChange={(e) => onUpdateTargetRole(e.target.value as TargetRole)}
              className="hidden sm:block px-2.5 py-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-label text-label-md"
            >
              {TARGET_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <button
              type="button"
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={onToggleDarkMode}
              className="w-9 h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-center hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                {darkMode ? 'light_mode' : 'dark_mode'}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-gutter-md lg:p-gutter-lg max-w-6xl w-full mx-auto">
          {activeTab === 'overview' && (
            <DashboardOverview
              profile={profile}
              resumeAnalysis={resumeAnalysis}
              mockHistory={mockHistory}
              questions={questions}
              masteredIds={masteredIds}
              studyTasks={studyTasks}
              onSwitchTab={onSwitchTab}
              onToggleTask={onToggleTask}
            />
          )}

          {activeTab === 'resume' && (
            <ResumeAnalyzerView
              analysis={resumeAnalysis}
              onAnalysisComplete={onAnalysisComplete}
              onSelectRecommendedRole={(role) => {
                onUpdateTargetRole(role);
                onSwitchTab('practice');
              }}
            />
          )}

          {activeTab === 'practice' && (
            <QuestionPracticeView
              questions={questions}
              masteredIds={masteredIds}
              defaultRole={profile.targetRole}
              defaultDifficulty={profile.difficulty}
              resumeSkills={resumeSkills}
              onAddQuestions={onAddQuestions}
              onToggleMastered={onToggleMastered}
            />
          )}

          {activeTab === 'mock' && (
            <MockInterviewView
              defaultRole={profile.targetRole}
              defaultDifficulty={profile.difficulty}
              resumeSkills={resumeSkills}
              mockHistory={mockHistory}
              onSaveSession={onSaveMockSession}
              onPlanWeakTopics={handlePlanWeakTopics}
            />
          )}

          {activeTab === 'planner' && (
            <StudyPlannerView
              profile={profile}
              tasks={studyTasks}
              mockHistory={mockHistory}
              onToggleTask={onToggleTask}
              onAddTask={onAddTask}
              onDeleteTask={onDeleteTask}
              onReplaceTasks={onReplaceTasks}
            />
          )}
        </main>
      </div>

      {/* Edit Profile Modal */}
      {profileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-gutter-md bg-black/50">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-modal-title"
            className="w-full max-w-md bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-lg p-gutter-lg shadow-lg flex flex-col gap-gutter-md"
          >
            <div className="flex items-center justify-between pb-3 border-b border-light-outline-variant dark:border-dark-outline-variant">
              <h2
                id="profile-modal-title"
                className="font-title text-title-lg text-light-on-surface dark:text-dark-on-surface"
              >
                Student Profile Settings
              </h2>
              <button
                type="button"
                aria-label="Close profile modal"
                onClick={() => setProfileModalOpen(false)}
                className="p-1 rounded border border-light-outline-variant dark:border-dark-outline-variant cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="prof-name" className="font-label text-label-md">
                  Full Name
                </label>
                <input
                  id="prof-name"
                  type="text"
                  required
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="px-3 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container font-body text-body-md"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="prof-degree" className="font-label text-label-md">
                    Degree Track
                  </label>
                  <select
                    id="prof-degree"
                    value={editDegree}
                    onChange={(e) => setEditDegree(e.target.value as DegreeTrack)}
                    className="px-3 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container font-body text-body-md"
                  >
                    <option value="MCA">MCA</option>
                    <option value="B.Tech">B.Tech</option>
                    <option value="BCA">BCA</option>
                    <option value="B.Sc CS">B.Sc CS</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="prof-grad" className="font-label text-label-md">
                    Graduation Year
                  </label>
                  <input
                    id="prof-grad"
                    type="text"
                    value={editGradYear}
                    onChange={(e) => setEditGradYear(e.target.value)}
                    className="px-3 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container font-body text-body-md"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="prof-college" className="font-label text-label-md">
                  College / Department
                </label>
                <input
                  id="prof-college"
                  type="text"
                  value={editCollege}
                  onChange={(e) => setEditCollege(e.target.value)}
                  className="px-3 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container font-body text-body-md"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="prof-role" className="font-label text-label-md">
                    Target Role
                  </label>
                  <select
                    id="prof-role"
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as TargetRole)}
                    className="px-3 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container font-body text-body-md"
                  >
                    {TARGET_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="prof-diff" className="font-label text-label-md">
                    Experience Level
                  </label>
                  <select
                    id="prof-diff"
                    value={editDifficulty}
                    onChange={(e) => setEditDifficulty(e.target.value as DifficultyLevel)}
                    className="px-3 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container font-body text-body-md"
                  >
                    {DIFFICULTIES.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="prof-hours" className="font-label text-label-md">
                  Weekly Study Goal (hours)
                </label>
                <input
                  id="prof-hours"
                  type="number"
                  min={1}
                  max={60}
                  value={editWeeklyHours}
                  onChange={(e) => setEditWeeklyHours(Number(e.target.value) || 10)}
                  className="px-3 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container font-body text-body-md tabular-nums"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-light-outline-variant dark:border-dark-outline-variant">
                <button
                  type="button"
                  onClick={() => setProfileModalOpen(false)}
                  className="px-4 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-4 py-2 rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-md disabled:opacity-60 cursor-pointer"
                >
                  {savingProfile ? 'Saving...' : 'Save Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
