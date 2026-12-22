import { lazy, Suspense, useEffect, useState } from 'react';
import { useSchedulerStore } from './store/useSchedulerStore';
import { Header } from './components/Header';
import { SetupView } from './components/SetupView';
import { ScheduleView } from './components/ScheduleView';
import { Drawer } from './components/Drawer';
import { CourseDetailDrawer } from './components/CourseDetailDrawer';
import { InsightsDrawer } from './components/InsightsDrawer';
import { PreferencesPanelBody, PreferencesPanelFooter } from './components/PreferencesPanel';
import { AssistantDrawerBody, AssistantDrawerFooter } from './components/AssistantDrawer';
import { CompareModal } from './components/modals/CompareModal';
import { ExportPngModal } from './components/modals/ExportPngModal';
import { Toast } from './components/Toast';
import { ReplaceClassDrawer } from './components/ReplaceClassDrawer';
import type { RankedSchedule, ScheduleUnit } from './core/types';
import { criterionToIssueKind, diagnose, type Issue } from './core/assistant/diagnostics';
import { applySchoolThemeToDocument } from './core/theme/schoolThemes';

// The Excel parser (xlsx) is large and only needed when uploading, so load it on demand.
const UploadExcelModal = lazy(() =>
  import('./components/modals/UploadExcelModal').then((m) => ({ default: m.UploadExcelModal }))
);

type DrawerState =
  | { type: 'course'; code: string; initialTrack?: 'main' | 'lab' }
  | { type: 'insights' }
  | { type: 'sort'; tab: 'presets' | 'priority' | 'weights' }
  | { type: 'chat' }
  | { type: 'replace'; unit: ScheduleUnit; schedule: RankedSchedule }
  | null;

export default function App() {
  const initDataset = useSchedulerStore((s) => s.initDataset);
  const dataset = useSchedulerStore((s) => s.dataset);
  const step = useSchedulerStore((s) => s.step);
  const theme = useSchedulerStore((s) => s.theme);
  const results = useSchedulerStore((s) => s.results);
  const currentIdx = useSchedulerStore((s) => s.currentIdx);
  const constraints = useSchedulerStore((s) => s.constraints);
  const weights = useSchedulerStore((s) => s.weights);
  const runFixIssue = useSchedulerStore((s) => s.runFixIssue);

  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [pngOpen, setPngOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');

  useEffect(() => {
    void initDataset();
  }, [initDataset]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    applySchoolThemeToDocument(
      dataset?.schoolId,
      theme,
      dataset?.themeColor,
      dataset?.schoolShortName,
      dataset?.schoolName
    );
  }, [dataset?.schoolId, dataset?.themeColor, dataset?.schoolShortName, dataset?.schoolName, theme]);

  const currentSchedule = results[currentIdx];

  const handleFixIssue = (issue: Issue) => {
    setDrawer({ type: 'chat' });
    void runFixIssue(issue);
  };

  const handleFixByCriterion = (criterionKey: string) => {
    const kind = criterionToIssueKind(criterionKey);
    if (!kind || !currentSchedule) return;
    const issues = diagnose(currentSchedule, constraints, weights);
    const matched = issues.find((i) => i.kind === kind) || {
      kind,
      days: kind === 'orphanDay' ? currentSchedule.metrics.orphanDays : [],
      title: 'Cải thiện lịch hiện tại',
      detail: '',
      severity: 'info' as const,
    };
    handleFixIssue(matched);
  };

  let drawerTitle = '';
  let drawerSubtitle = '';
  if (drawer?.type === 'course') {
    const info = dataset?.courses[drawer.code];
    drawerTitle = info ? `${info.code} · ${info.name}` : drawer.code;
    drawerSubtitle = info ? `${info.credits} tín chỉ · ${info.mainUnits.length} lớp chính` : '';
  } else if (drawer?.type === 'insights') {
    drawerTitle = `Đánh giá phương án ${currentIdx + 1}`;
    drawerSubtitle = currentSchedule ? `${currentSchedule.score}/100 điểm · ${currentSchedule.metrics.totalCredits} TC` : '';
  } else if (drawer?.type === 'sort') {
    drawerTitle = 'Điều bạn coi trọng';
    drawerSubtitle = 'Chọn mức độ cho từng yếu tố để xếp hạng lịch';
  } else if (drawer?.type === 'replace') {
    drawerTitle = `Tìm lớp thay thế · ${drawer.unit.courseCode}`;
    drawerSubtitle = drawer.unit.courseName;
  } else if (drawer?.type === 'chat') {
    drawerTitle = 'Trợ lý TKB';
    drawerSubtitle = 'Mô tả & điều chỉnh lịch bằng lời';
  }

  const isNonModalDrawer = drawer?.type === 'sort' || drawer?.type === 'chat';

  return (
    <div className={`min-h-screen flex flex-col bg-[var(--background)] text-[var(--foreground)] transition-[padding] duration-200 ${isNonModalDrawer ? 'lg:pr-[400px]' : ''}`}>
      <Header
        onOpenUpload={() => setUploadOpen(true)}
        onOpenCompare={() => setCompareOpen(true)}
        onOpenChat={() => setDrawer({ type: 'chat' })}
      />

      {step === 1 ? (
        <SetupView
          onOpenCourseDetail={(code) => setDrawer({ type: 'course', code })}
          onOpenUpload={() => setUploadOpen(true)}
        />
      ) : (
        <ScheduleView
          onOpenInsights={() => setDrawer({ type: 'insights' })}
          onOpenSort={() => setDrawer({ type: 'sort', tab: 'presets' })}
          onOpenExportPng={() => setPngOpen(true)}
          onOpenCourseDetail={(code, initialTrack) => setDrawer({ type: 'course', code, initialTrack })}
          onClassFull={(unit, schedule) => setDrawer({ type: 'replace', unit, schedule })}
          onFixIssue={handleFixIssue}
        />
      )}

      <Drawer
        open={drawer !== null}
        modal={!isNonModalDrawer}
        title={drawerTitle}
        subtitle={drawerSubtitle}
        onClose={() => setDrawer(null)}
        footer={
          drawer?.type === 'chat' ? (
            <AssistantDrawerFooter input={chatInput} setInput={setChatInput} />
          ) : drawer?.type === 'sort' ? (
            <PreferencesPanelFooter />
          ) : undefined
        }
      >
        {drawer?.type === 'course' && (
          <CourseDetailDrawer courseCode={drawer.code} initialTrack={drawer.initialTrack} />
        )}
        {drawer?.type === 'insights' && (
          <InsightsDrawer
            onOpenTuneWeights={() => setDrawer({ type: 'sort', tab: 'presets' })}
            onFixIssueKind={handleFixByCriterion}
          />
        )}
        {drawer?.type === 'sort' && <PreferencesPanelBody />}
        {drawer?.type === 'chat' && <AssistantDrawerBody />}
        {drawer?.type === 'replace' && (
          <ReplaceClassDrawer
            key={drawer.unit.unitId}
            fullUnit={drawer.unit}
            scheduleUnits={drawer.schedule.units}
            baseScore={drawer.schedule.score}
            baseDays={drawer.schedule.metrics.days}
            onDone={() => setDrawer(null)}
          />
        )}
      </Drawer>

      {uploadOpen && (
        <Suspense fallback={null}>
          <UploadExcelModal open={uploadOpen} onClose={() => setUploadOpen(false)} />
        </Suspense>
      )}
      <CompareModal open={compareOpen} onClose={() => setCompareOpen(false)} />
      <ExportPngModal open={pngOpen} onClose={() => setPngOpen(false)} />
      <Toast />
    </div>
  );
}
