import { memo, useEffect, useMemo, useRef, useState } from 'react';
import './academy.css';
import {
  handleSearchInputKeyDown,
  handleTablistKeyDown,
  tryFocusSearchInput,
} from '../../design-system/a11y';
import { prefersReducedMotion, resetWindowScrollTop, scrollItemIntoContainerView } from '../../utils/scroll';
import { getProfileScopedStorageKey } from '../../utils/storageNamespace';
import {
  ACADEMY_LESSONS,
  ACADEMY_TRACK_LABELS,
  type AcademyJumpTarget,
  type AcademyLesson,
  type AcademyTrack,
} from './lessons';

export interface AcademyViewContext {
  trackFilter: 'all' | AcademyTrack;
  searchQuery: string;
  selectedId: string;
  quizSelection: Record<string, number>;
  readerScrollTop: number;
}

interface AcademyViewProps {
  onNavigateTarget: (target: AcademyJumpTarget) => void;
  initialContext?: Partial<AcademyViewContext>;
  onContextChange?: (ctx: AcademyViewContext) => void;
  storageProfile?: string | null;
  storageProfileReady?: boolean;
}

const STORAGE_KEY = 'bcm_academy_completed_v1';
const ACADEMY_STORAGE_VERSION = 1;
export const ACADEMY_SEARCH_INPUT_MAX_LEN = 120;

export function getAcademyStorageKey(profile?: string | null): string {
  return getProfileScopedStorageKey(STORAGE_KEY, profile);
}
const VALID_LESSON_IDS = new Set(ACADEMY_LESSONS.map((lesson) => lesson.id));
const LESSON_BY_ID = new Map(ACADEMY_LESSONS.map((lesson) => [lesson.id, lesson]));
const VALID_TRACKS = new Set<'all' | AcademyTrack>(['all', 'risk', 'leverage', 'orderbook']);

function sanitizeTrackFilter(raw: unknown): 'all' | AcademyTrack {
  return typeof raw === 'string' && VALID_TRACKS.has(raw as 'all' | AcademyTrack)
    ? (raw as 'all' | AcademyTrack)
    : 'all';
}

function sanitizeSelectedId(raw: unknown): string {
  return typeof raw === 'string' && VALID_LESSON_IDS.has(raw) ? raw : ACADEMY_LESSONS[0].id;
}

function sanitizeQuizSelection(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const next: Record<string, number> = {};
  for (const [lessonId, idx] of Object.entries(raw as Record<string, unknown>)) {
    const lesson = LESSON_BY_ID.get(lessonId);
    if (
      lesson &&
      typeof idx === 'number' &&
      Number.isInteger(idx) &&
      idx >= 0 &&
      idx < lesson.quiz.options.length
    ) {
      next[lessonId] = idx;
    }
  }
  return next;
}

function sanitizeScrollTop(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

interface AcademyStorageEnvelope {
  version: number;
  completedIds: string[];
  quizSelection?: Record<string, number>;
}

function sanitizeCompletedIds(rawList: unknown[]): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const item of rawList) {
    if (typeof item === 'string' && VALID_LESSON_IDS.has(item) && !seen.has(item)) {
      seen.add(item);
      valid.push(item);
    }
  }
  return valid;
}

export function filterAcademyLessons(
  track: 'all' | AcademyTrack,
  query: string,
): AcademyLesson[] {
  const q = query.trim().slice(0, ACADEMY_SEARCH_INPUT_MAX_LEN).toLowerCase();
  return ACADEMY_LESSONS.filter((lesson) => {
    if (track !== 'all' && lesson.track !== track) return false;
    if (!q) return true;
    return (
      lesson.title.toLowerCase().includes(q) ||
      lesson.subtitle.toLowerCase().includes(q) ||
      lesson.formulaExpr.toLowerCase().includes(q) ||
      lesson.sections.some(
        (s) => s.heading.toLowerCase().includes(q) || s.body.toLowerCase().includes(q),
      )
    );
  });
}

export function parseAcademyStorageRaw(raw: string | null): {
  ids: string[];
  quizSelection: Record<string, number>;
  parseFailed: boolean;
  futureVersion: boolean;
} {
  if (!raw) return { ids: [], quizSelection: {}, parseFailed: false, futureVersion: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return {
        ids: sanitizeCompletedIds(parsed),
        quizSelection: {},
        parseFailed: false,
        futureVersion: false,
      };
    }
    if (parsed && typeof parsed === 'object') {
      const env = parsed as Partial<AcademyStorageEnvelope>;
      const futureVersion =
        typeof env.version === 'number' &&
        Number.isFinite(env.version) &&
        env.version > ACADEMY_STORAGE_VERSION;
      if (Array.isArray(env.completedIds)) {
        return {
          ids: sanitizeCompletedIds(env.completedIds),
          quizSelection: sanitizeQuizSelection(env.quizSelection),
          parseFailed: false,
          futureVersion,
        };
      }
      if (futureVersion) {
        return { ids: [], quizSelection: {}, parseFailed: false, futureVersion: true };
      }
    }
    return { ids: [], quizSelection: {}, parseFailed: true, futureVersion: false };
  } catch {
    return { ids: [], quizSelection: {}, parseFailed: true, futureVersion: false };
  }
}

export function parseCompletedIdsRaw(raw: string | null): {
  ids: string[];
  parseFailed: boolean;
} {
  const parsed = parseAcademyStorageRaw(raw);
  return { ids: parsed.ids, parseFailed: parsed.parseFailed };
}

function loadAcademyStorageState(profile?: string | null): {
  ids: string[];
  quizSelection: Record<string, number>;
  parseFailed: boolean;
  futureVersion: boolean;
} {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ids: [], quizSelection: {}, parseFailed: false, futureVersion: false };
  }
  try {
    return parseAcademyStorageRaw(window.localStorage.getItem(getAcademyStorageKey(profile)));
  } catch {
    return { ids: [], quizSelection: {}, parseFailed: true, futureVersion: false };
  }
}

function saveAcademyStorageState(
  ids: string[],
  quizSelection: Record<string, number>,
  profile?: string | null,
): { ok: boolean; futureVersionBlocked: boolean } {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ok: false, futureVersionBlocked: false };
  }
  try {
    const key = getAcademyStorageKey(profile);
    if (parseAcademyStorageRaw(window.localStorage.getItem(key)).futureVersion) {
      return { ok: false, futureVersionBlocked: true };
    }
    const payload: AcademyStorageEnvelope = {
      version: ACADEMY_STORAGE_VERSION,
      completedIds: sanitizeCompletedIds(ids),
      quizSelection: sanitizeQuizSelection(quizSelection),
    };
    window.localStorage.setItem(key, JSON.stringify(payload));
    return { ok: true, futureVersionBlocked: false };
  } catch {
    return { ok: false, futureVersionBlocked: false };
  }
}

export const AcademyView = memo(function AcademyView({
  onNavigateTarget,
  initialContext,
  onContextChange,
  storageProfile = null,
  storageProfileReady = true,
}: AcademyViewProps) {
  const [trackFilter, setTrackFilter] = useState<'all' | AcademyTrack>(() =>
    sanitizeTrackFilter(initialContext?.trackFilter),
  );
  const [searchQuery, setSearchQuery] = useState(() =>
    typeof initialContext?.searchQuery === 'string'
      ? initialContext.searchQuery.slice(0, ACADEMY_SEARCH_INPUT_MAX_LEN)
      : '',
  );
  const [selectedId, setSelectedId] = useState<string>(() =>
    sanitizeSelectedId(initialContext?.selectedId),
  );
  const initialStorageRef = useRef<{
    ids: string[];
    quizSelection: Record<string, number>;
    parseFailed: boolean;
    futureVersion: boolean;
  } | null>(null);
  if (initialStorageRef.current === null) {
    initialStorageRef.current = storageProfileReady
      ? loadAcademyStorageState(storageProfile)
      : { ids: [], quizSelection: {}, parseFailed: false, futureVersion: false };
  }
  const [completedIds, setCompletedIds] = useState<string[]>(() => initialStorageRef.current!.ids);
  const [storageWarning, setStorageWarning] = useState<string | null>(() =>
    initialStorageRef.current!.futureVersion
      ? '检测到高版本客户端写入的学习进度，已开启只读保护以防降级覆盖（升级客户端后可继续保存）'
      : null,
  );
  const hydratedAcademyKeyRef = useRef<string | null>(
    storageProfileReady ? getAcademyStorageKey(storageProfile) : null,
  );
  const pendingToggleDeltaRef = useRef<{ added: Set<string>; removed: Set<string> }>({
    added: new Set(),
    removed: new Set(),
  });
  const pendingQuizDeltaRef = useRef<Record<string, number>>({});
  const [quizSelection, setQuizSelection] = useState<Record<string, number>>(() => ({
    ...initialStorageRef.current!.quizSelection,
    ...sanitizeQuizSelection(initialContext?.quizSelection),
  }));
  const syllabusRef = useRef<HTMLElement | null>(null);
  const readerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const readerScrollTopRef = useRef<number>(sanitizeScrollTop(initialContext?.readerScrollTop));
  const lessonButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const didMountRef = useRef(false);
  const userMutatedRef = useRef(false);
  const onContextChangeRef = useRef(onContextChange);
  onContextChangeRef.current = onContextChange;
  const contextSnapshotRef = useRef<AcademyViewContext>({
    trackFilter,
    searchQuery,
    selectedId,
    quizSelection,
    readerScrollTop: readerScrollTopRef.current,
  });
  contextSnapshotRef.current = {
    trackFilter,
    searchQuery,
    selectedId,
    quizSelection,
    readerScrollTop: readerScrollTopRef.current,
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      tryFocusSearchInput(ev, searchInputRef.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    onContextChangeRef.current?.(contextSnapshotRef.current);
  }, [trackFilter, searchQuery, selectedId, quizSelection]);

  useEffect(() => {
    if (readerRef.current && readerScrollTopRef.current > 0) {
      readerRef.current.scrollTop = readerScrollTopRef.current;
    }
    if (
      syllabusRef.current &&
      syllabusRef.current.clientHeight > 0 &&
      selectedId !== ACADEMY_LESSONS[0].id
    ) {
      scrollItemIntoContainerView(
        syllabusRef.current,
        lessonButtonRefs.current[selectedId] ?? null,
      );
    }
    // Restore persisted reader/syllabus scroll once on remount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!storageProfileReady) return;
    const targetKey = getAcademyStorageKey(storageProfile);
    if (hydratedAcademyKeyRef.current === targetKey) return;
    hydratedAcademyKeyRef.current = targetKey;
    const baseState = loadAcademyStorageState(storageProfile);
    if (baseState.futureVersion) {
      setStorageWarning(
        '检测到高版本客户端写入的学习进度，已开启只读保护以防降级覆盖（升级客户端后可继续保存）',
      );
    }
    const { added, removed } = pendingToggleDeltaRef.current;
    const pendingQuiz = pendingQuizDeltaRef.current;
    const hasPendingQuiz = Object.keys(pendingQuiz).length > 0;
    if (added.size === 0 && removed.size === 0 && !hasPendingQuiz) {
      if (!userMutatedRef.current) {
        setCompletedIds(baseState.ids);
        setQuizSelection((prev) => ({ ...baseState.quizSelection, ...prev }));
      }
      return;
    }
    const merged = sanitizeCompletedIds([
      ...baseState.ids.filter((id) => !removed.has(id)),
      ...added,
    ]);
    const mergedQuiz = sanitizeQuizSelection({
      ...baseState.quizSelection,
      ...pendingQuiz,
    });
    pendingToggleDeltaRef.current = { added: new Set(), removed: new Set() };
    pendingQuizDeltaRef.current = {};
    userMutatedRef.current = true;
    setCompletedIds(merged);
    setQuizSelection(mergedQuiz);
  }, [storageProfile, storageProfileReady]);

  useEffect(() => {
    if (!userMutatedRef.current || !storageProfileReady) {
      return;
    }
    const res = saveAcademyStorageState(completedIds, quizSelection, storageProfile);
    setStorageWarning(
      res.ok
        ? null
        : res.futureVersionBlocked
          ? '检测到高版本客户端写入的学习进度，已开启只读保护以防降级覆盖（升级客户端后可继续保存）'
          : '本地学习进度保存失败（存储空间受限或已禁用），本次已完成课程仅在当前会话保留',
    );
  }, [completedIds, quizSelection, storageProfile, storageProfileReady]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const targetKey = getAcademyStorageKey(storageProfile);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== targetKey) return;
      const incoming = parseAcademyStorageRaw(ev.newValue);
      if (incoming.parseFailed) return;
      setCompletedIds((prev) => sanitizeCompletedIds([...prev, ...incoming.ids]));
      if (Object.keys(incoming.quizSelection).length > 0) {
        setQuizSelection((prev) => ({ ...incoming.quizSelection, ...prev }));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [storageProfile]);

  const filteredLessons = useMemo(
    () => filterAcademyLessons(trackFilter, searchQuery),
    [trackFilter, searchQuery],
  );

  const activeLesson = useMemo(() => {
    return (
      filteredLessons.find((l) => l.id === selectedId) ??
      filteredLessons[0] ??
      ACADEMY_LESSONS.find((l) => l.id === selectedId) ??
      ACADEMY_LESSONS[0]
    );
  }, [filteredLessons, selectedId]);

  const prevActiveLessonIdRef = useRef<string>(activeLesson.id);
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      prevActiveLessonIdRef.current = activeLesson.id;
      return;
    }
    if (prevActiveLessonIdRef.current !== activeLesson.id) {
      prevActiveLessonIdRef.current = activeLesson.id;
      readerScrollTopRef.current = 0;
      contextSnapshotRef.current = {
        ...contextSnapshotRef.current,
        readerScrollTop: 0,
      };
      onContextChangeRef.current?.(contextSnapshotRef.current);
      if (readerRef.current) {
        if (typeof readerRef.current.scrollTo === 'function') {
          readerRef.current.scrollTo(0, 0);
        }
        readerRef.current.scrollTop = 0;
      }
    }
    scrollItemIntoContainerView(
      syllabusRef.current,
      lessonButtonRefs.current[activeLesson.id] ?? null,
    );
  }, [activeLesson.id, filteredLessons]);

  const resetReaderScrollTop = () => {
    readerScrollTopRef.current = 0;
    if (readerRef.current) {
      if (typeof readerRef.current.scrollTo === 'function') {
        readerRef.current.scrollTo(0, 0);
      }
      readerRef.current.scrollTop = 0;
    }
  };

  const selectLesson = (id: string) => {
    resetReaderScrollTop();
    setSelectedId(id);
    resetWindowScrollTop();
  };

  const handleSelectTrack = (nextTrack: 'all' | AcademyTrack) => {
    setTrackFilter(nextTrack);
    const nextFiltered = filterAcademyLessons(nextTrack, searchQuery);
    if (nextFiltered.length > 0) {
      if (!nextFiltered.some((l) => l.id === selectedId)) {
        resetReaderScrollTop();
        setSelectedId(nextFiltered[0].id);
        resetWindowScrollTop();
      }
    } else if (nextTrack !== 'all' && activeLesson.track !== nextTrack) {
      const fallbackInTrack =
        ACADEMY_LESSONS.find((l) => l.track === nextTrack) ?? ACADEMY_LESSONS[0];
      if (fallbackInTrack.id !== selectedId) {
        resetReaderScrollTop();
        setSelectedId(fallbackInTrack.id);
        resetWindowScrollTop();
      }
    }
  };

  const handleResetFilters = () => {
    setTrackFilter('all');
    setSearchQuery('');
  };

  const isCompleted = completedIds.includes(activeLesson.id);
  const completedCount = completedIds.length;
  const progressPct = Math.min(100, Math.round((completedCount / ACADEMY_LESSONS.length) * 100));
  const selectedQuizIdx = quizSelection[activeLesson.id];
  const trackLessonCount = useMemo(
    () =>
      trackFilter === 'all'
        ? ACADEMY_LESSONS.length
        : ACADEMY_LESSONS.filter((l) => l.track === trackFilter).length,
    [trackFilter],
  );

  const toggleCompleted = (id: string) => {
    userMutatedRef.current = true;
    const isUnawaitedHydration =
      !storageProfileReady ||
      hydratedAcademyKeyRef.current !== getAcademyStorageKey(storageProfile);
    setCompletedIds((prev) => {
      const removing = prev.includes(id);
      if (isUnawaitedHydration) {
        if (removing) {
          pendingToggleDeltaRef.current.added.delete(id);
          pendingToggleDeltaRef.current.removed.add(id);
        } else {
          pendingToggleDeltaRef.current.removed.delete(id);
          pendingToggleDeltaRef.current.added.add(id);
        }
      }
      return removing ? prev.filter((item) => item !== id) : [...prev, id];
    });
  };

  const markCompletedAndNext = (currentId: string, nextId: string) => {
    userMutatedRef.current = true;
    if (
      !storageProfileReady ||
      hydratedAcademyKeyRef.current !== getAcademyStorageKey(storageProfile)
    ) {
      pendingToggleDeltaRef.current.removed.delete(currentId);
      pendingToggleDeltaRef.current.added.add(currentId);
    }
    setCompletedIds((prev) => (prev.includes(currentId) ? prev : [...prev, currentId]));
    selectLesson(nextId);
  };

  const navLessons = useMemo(
    () =>
      filteredLessons.some((l) => l.id === activeLesson.id)
        ? filteredLessons
        : ACADEMY_LESSONS,
    [filteredLessons, activeLesson.id],
  );
  const activeIdxInNav = navLessons.findIndex((l) => l.id === activeLesson.id);
  const prevLesson = activeIdxInNav > 0 ? navLessons[activeIdxInNav - 1] : null;
  const nextLesson =
    activeIdxInNav >= 0 && activeIdxInNav < navLessons.length - 1
      ? navLessons[activeIdxInNav + 1]
      : null;
  const showQuizCompleteAndNext = Boolean(
    selectedQuizIdx !== undefined &&
      selectedQuizIdx === activeLesson.quiz.correctIndex &&
      !isCompleted &&
      nextLesson,
  );

  return (
    <main className="ac-container">
      {/* Header Hero & Offline Progress */}
      <section className="ac-hero">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="bn-badge-tag">离线可读 · 12 节系统化实战课程</span>
            <span className="micro-badge">仓位风控 × 杠杆三口径 × 异动盘口</span>
          </div>
          <h1 style={{ fontSize: 20, fontWeight: 700 }}>
            币安合约跟单实战交易学院
          </h1>
          <p style={{ color: 'var(--color-SecondaryText)', fontSize: 13 }}>
            内置全套离线量化风控讲义与随堂自测，无需联网即可随时查阅公式推演与避坑清单。
          </p>
        </div>

        <div className="ac-progress-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <span style={{ color: 'var(--color-SecondaryText)', fontSize: 12 }}>学习进度</span>
            <b className="num" style={{ color: 'var(--color-PrimaryYellow)', fontSize: 14 }}>
              已完成 {completedCount} / {ACADEMY_LESSONS.length} 课 ({progressPct}%)
            </b>
          </div>
          <div
            style={{
              height: 6,
              borderRadius: 3,
              background: 'var(--color-Input)',
              overflow: 'hidden',
              marginTop: 8,
            }}
          >
            <div
              style={{
                width: `${progressPct}%`,
                height: '100%',
                background: 'var(--color-BtnBg)',
                transition: prefersReducedMotion() ? 'none' : 'width 0.2s ease',
              }}
            />
          </div>
        </div>
      </section>

      {storageWarning && (
        <div
          role="alert"
          data-testid="academy-storage-warning"
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            background: 'rgba(240, 185, 11, 0.12)',
            border: '1px solid rgba(240, 185, 11, 0.35)',
            color: 'var(--color-PrimaryYellow)',
            fontSize: 12,
            lineHeight: '18px',
          }}
        >
          {storageWarning}
        </div>
      )}

      {/* Filter & Offline Search Bar */}
      <section className="ac-toolbar">
        <div
          role="tablist"
          aria-label="课程主题过滤"
          onKeyDown={handleTablistKeyDown}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
        >
          {(['all', 'risk', 'leverage', 'orderbook'] as const).map((tr) => (
            <button
              key={tr}
              type="button"
              role="tab"
              aria-selected={trackFilter === tr}
              tabIndex={trackFilter === tr ? 0 : -1}
              className={`bn-pill-tab ${trackFilter === tr ? 'active' : ''}`}
              onClick={() => handleSelectTrack(tr)}
            >
              {ACADEMY_TRACK_LABELS[tr]}
            </button>
          ))}
        </div>
        <div className="bn-field ac-search-field" style={{ height: 34, gap: 6 }}>
          <input
            ref={searchInputRef}
            aria-label="离线搜索交易学院课程"
            aria-keyshortcuts="/ Control+k Meta+k"
            title="快捷键：Ctrl+K 或 / 聚焦搜索，Esc 清空并失焦"
            placeholder="搜索课程关键词（如 强平 / 马丁 / OI）"
            maxLength={ACADEMY_SEARCH_INPUT_MAX_LEN}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value.slice(0, ACADEMY_SEARCH_INPUT_MAX_LEN))}
            onKeyDown={(e) =>
              handleSearchInputKeyDown(e, {
                hasValue: Boolean(searchQuery),
                onClear: () => setSearchQuery(''),
              })
            }
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              className="ac-search-clear-btn"
              aria-label="清空搜索关键词"
              title="清空搜索关键词"
              onClick={() => setSearchQuery('')}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M4.5 4.5l7 7M11.5 4.5l-7 7"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
        </div>
      </section>

      {/* Main Split: 12-Lesson Syllabus + Structured Reader */}
      <div className="ac-grid">
        <aside
          ref={syllabusRef}
          className="ac-syllabus"
          aria-label="12 节课程目录"
        >
          <div
            role="tablist"
            aria-label="12 节课程选项卡"
            aria-orientation="vertical"
            onKeyDown={(ev) => handleTablistKeyDown(ev, { orientation: 'vertical' })}
            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
          >
          {filteredLessons.map((lesson) => {
            const active = lesson.id === activeLesson.id;
            const done = completedIds.includes(lesson.id);
            return (
              <button
                key={lesson.id}
                ref={(el) => {
                  lessonButtonRefs.current[lesson.id] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={`ac-lesson-item ${active ? 'active' : ''}`}
                onClick={() => selectLesson(lesson.id)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="num" style={{ fontSize: 11, color: active ? 'var(--color-PrimaryYellow)' : 'var(--color-TertiaryText)', fontWeight: 700 }}>
                    第 {String(lesson.number).padStart(2, '0')} 课 · {lesson.trackLabel}
                  </span>
                  <span
                    className="num"
                    style={{
                      fontSize: 10,
                      padding: '1px 6px',
                      borderRadius: 4,
                      background: done ? 'var(--color-DepthBuyBg)' : 'var(--color-Input)',
                      color: done ? 'var(--color-Buy)' : 'var(--color-TertiaryText)',
                    }}
                  >
                    {done ? '已学完' : `${lesson.durationMin}m`}
                  </span>
                </div>
                <div style={{ fontSize: 13, fontWeight: active ? 700 : 500, marginTop: 4, lineHeight: '18px' }}>
                  {lesson.title}
                </div>
              </button>
            );
          })}
          </div>
          {filteredLessons.length === 0 && (
            <div className="ac-empty-state">
              <p>
                {trackFilter !== 'all'
                  ? `在「${ACADEMY_TRACK_LABELS[trackFilter]}」赛道下未找到匹配课程，可清空关键词恢复本赛道 ${trackLessonCount} 节课程，或重置筛选查看全部 ${ACADEMY_LESSONS.length} 课。`
                  : `未找到匹配课程，可清空关键词恢复全部 ${ACADEMY_LESSONS.length} 节课程。`}
              </p>
              <div className="ac-empty-actions">
                <button
                  type="button"
                  className="bn-btn-yellow"
                  style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                  onClick={handleResetFilters}
                >
                  重置筛选并查看全部 {ACADEMY_LESSONS.length} 课
                </button>
                {trackFilter !== 'all' && searchQuery.length > 0 && (
                  <button
                    type="button"
                    className="bn-btn-gray"
                    style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                    onClick={() => setSearchQuery('')}
                  >
                    仅清空关键词
                  </button>
                )}
              </div>
            </div>
          )}
        </aside>

        <article
          ref={readerRef}
          className="ac-reader"
          aria-label="课程正文"
          onScroll={(e) => {
            const nextTop = e.currentTarget.scrollTop;
            readerScrollTopRef.current = nextTop;
            contextSnapshotRef.current = {
              ...contextSnapshotRef.current,
              readerScrollTop: nextTop,
            };
            onContextChangeRef.current?.(contextSnapshotRef.current);
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="bn-badge-tag num">
                  第 {String(activeLesson.number).padStart(2, '0')} 课 · {activeLesson.trackLabel}
                </span>
                <span className="micro-badge">{activeLesson.level}</span>
                <span className="micro-badge num">预计 {activeLesson.durationMin} 分钟</span>
              </div>
              <h2 style={{ fontSize: 18, fontWeight: 700, marginTop: 10 }}>{activeLesson.title}</h2>
              <p style={{ color: 'var(--color-SecondaryText)', marginTop: 4, fontSize: 13 }}>
                {activeLesson.subtitle}
              </p>
            </div>
            {isCompleted && <span className="ac-done-badge">已学完</span>}
          </div>

          {/* Core Formula Box */}
          <div className="ac-formula-box">
            <div style={{ fontSize: 11, color: 'var(--color-PrimaryYellow)', fontWeight: 700 }}>
              {activeLesson.formulaTitle}
            </div>
            <div className="num" style={{ fontSize: 13, fontWeight: 600, marginTop: 4, lineHeight: '20px' }}>
              {activeLesson.formulaExpr}
            </div>
          </div>

          {/* Structured Sections */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {activeLesson.sections.map((sec) => (
              <section key={sec.heading} className="ac-section-card">
                <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>{sec.heading}</h3>
                <p style={{ color: 'var(--color-SecondaryText)', fontSize: 13, lineHeight: '21px' }}>
                  {sec.body}
                </p>
              </section>
            ))}
          </div>

          {/* Pitfalls */}
          <div className="ac-pitfall-box">
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-Sell)', marginBottom: 6 }}>
              常见误区与避坑要点
            </div>
            <ul style={{ paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--color-PrimaryText)', fontSize: 13 }}>
              {activeLesson.pitfalls.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>

          {/* Interactive Self-Check Quiz */}
          <div className="ac-quiz-box">
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
              随堂自测：{activeLesson.quiz.question}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {activeLesson.quiz.options.map((opt, idx) => {
                const picked = selectedQuizIdx === idx;
                const isCorrect = idx === activeLesson.quiz.correctIndex;
                let borderColor = 'var(--color-Line)';
                let bg = 'var(--color-BasicBg)';
                if (selectedQuizIdx !== undefined) {
                  if (isCorrect) {
                    borderColor = 'var(--color-Buy)';
                    bg = 'var(--color-DepthBuyBg)';
                  } else if (picked) {
                    borderColor = 'var(--color-Sell)';
                    bg = 'var(--color-DepthSellBg)';
                  }
                }
                return (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={picked}
                    onClick={() => {
                      userMutatedRef.current = true;
                      if (
                        !storageProfileReady ||
                        hydratedAcademyKeyRef.current !== getAcademyStorageKey(storageProfile)
                      ) {
                        pendingQuizDeltaRef.current[activeLesson.id] = idx;
                      }
                      setQuizSelection((prev) => ({ ...prev, [activeLesson.id]: idx }));
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: `1px solid ${borderColor}`,
                      background: bg,
                      color: 'var(--color-PrimaryText)',
                      fontSize: 13,
                      cursor: 'pointer',
                    }}
                  >
                    {String.fromCharCode(65 + idx)}. {opt}
                  </button>
                );
              })}
            </div>
            {selectedQuizIdx !== undefined && (
              <div
                style={{
                  marginTop: 10,
                  padding: '8px 12px',
                  borderRadius: 6,
                  background: 'var(--color-CardBg)',
                  fontSize: 12,
                  color:
                    selectedQuizIdx === activeLesson.quiz.correctIndex
                      ? 'var(--color-Buy)'
                      : 'var(--color-PrimaryYellow)',
                  lineHeight: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div>
                  {selectedQuizIdx === activeLesson.quiz.correctIndex ? '回答正确：' : '解析提示：'}
                  {activeLesson.quiz.explanation}
                </div>
                {showQuizCompleteAndNext && nextLesson && (
                  <div>
                    <button
                      type="button"
                      className="bn-btn-yellow"
                      style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                      onClick={() => markCompletedAndNext(activeLesson.id, nextLesson.id)}
                    >
                      标记已学完并进入下一课
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Practice Action + Single Completion & Prev/Next Navigation */}
          <div className="ac-reader-footer">
            <button
              type="button"
              className="bn-btn-yellow"
              onClick={() => onNavigateTarget(activeLesson.practiceTarget)}
            >
              {activeLesson.practiceLabel}
            </button>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {!showQuizCompleteAndNext && (
                <button
                  type="button"
                  className={`ac-complete-btn ${isCompleted ? 'done' : ''}`}
                  title={isCompleted ? '点击取消已学完状态' : '标记本课已学完'}
                  onClick={() => toggleCompleted(activeLesson.id)}
                >
                  {isCompleted ? '已学完（点击取消）' : '标记本课已学完'}
                </button>
              )}
              <button
                type="button"
                className="bn-btn-gray"
                disabled={!prevLesson}
                onClick={() => prevLesson && selectLesson(prevLesson.id)}
              >
                上一课
              </button>
              <button
                type="button"
                className="bn-btn-gray"
                disabled={!nextLesson}
                onClick={() => nextLesson && selectLesson(nextLesson.id)}
              >
                下一课
              </button>
            </div>
          </div>
        </article>
      </div>
    </main>
  );
});
