import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { resetWindowScrollTop, scrollItemIntoContainerView } from '../../utils/scroll';
import {
  ACADEMY_LESSONS,
  ACADEMY_TRACK_LABELS,
  type AcademyJumpTarget,
  type AcademyTrack,
} from './lessons';

interface AcademyViewProps {
  onNavigateTarget: (target: AcademyJumpTarget) => void;
}

const STORAGE_KEY = 'bcm_academy_completed_v1';

function loadCompletedIds(): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveCompletedIds(ids: string[]) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota / sandbox restrictions
  }
}

export const AcademyView = memo(function AcademyView({ onNavigateTarget }: AcademyViewProps) {
  const [trackFilter, setTrackFilter] = useState<'all' | AcademyTrack>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(ACADEMY_LESSONS[0].id);
  const [completedIds, setCompletedIds] = useState<string[]>(() => loadCompletedIds());
  const [quizSelection, setQuizSelection] = useState<Record<string, number>>({});
  const syllabusRef = useRef<HTMLElement | null>(null);
  const lessonButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const didMountRef = useRef(false);

  useEffect(() => {
    saveCompletedIds(completedIds);
  }, [completedIds]);

  const filteredLessons = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ACADEMY_LESSONS.filter((lesson) => {
      if (trackFilter !== 'all' && lesson.track !== trackFilter) return false;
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
  }, [trackFilter, searchQuery]);

  const activeLesson = useMemo(() => {
    return (
      filteredLessons.find((l) => l.id === selectedId) ??
      ACADEMY_LESSONS.find((l) => l.id === selectedId) ??
      ACADEMY_LESSONS[0]
    );
  }, [filteredLessons, selectedId]);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    scrollItemIntoContainerView(
      syllabusRef.current,
      lessonButtonRefs.current[activeLesson.id] ?? null,
    );
  }, [activeLesson.id, filteredLessons]);

  const selectLesson = (id: string) => {
    setSelectedId(id);
    resetWindowScrollTop();
  };

  const isCompleted = completedIds.includes(activeLesson.id);
  const completedCount = completedIds.length;
  const progressPct = Math.round((completedCount / ACADEMY_LESSONS.length) * 100);
  const selectedQuizIdx = quizSelection[activeLesson.id];

  const toggleCompleted = (id: string) => {
    setCompletedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const activeIdxInAll = ACADEMY_LESSONS.findIndex((l) => l.id === activeLesson.id);
  const prevLesson = activeIdxInAll > 0 ? ACADEMY_LESSONS[activeIdxInAll - 1] : null;
  const nextLesson =
    activeIdxInAll >= 0 && activeIdxInAll < ACADEMY_LESSONS.length - 1
      ? ACADEMY_LESSONS[activeIdxInAll + 1]
      : null;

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
                transition: 'width 0.2s ease',
              }}
            />
          </div>
        </div>
      </section>

      {/* Filter & Offline Search Bar */}
      <section className="ac-toolbar">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {(['all', 'risk', 'leverage', 'orderbook'] as const).map((tr) => (
            <button
              key={tr}
              type="button"
              className={`bn-pill-tab ${trackFilter === tr ? 'active' : ''}`}
              onClick={() => setTrackFilter(tr)}
            >
              {ACADEMY_TRACK_LABELS[tr]}
            </button>
          ))}
        </div>
        <div className="bn-field ac-search-field" style={{ height: 34 }}>
          <input
            aria-label="离线搜索交易学院课程"
            placeholder="搜索课程关键词（如 强平 / 马丁 / OI）"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </section>

      {/* Main Split: 12-Lesson Syllabus + Structured Reader */}
      <div className="ac-grid">
        <aside ref={syllabusRef} className="ac-syllabus" aria-label="12 节课程目录">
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
                className={`ac-lesson-item ${active ? 'active' : ''}`}
                onClick={() => selectLesson(lesson.id)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="num" style={{ fontSize: 11, color: active ? 'var(--color-PrimaryYellow)' : 'var(--color-TertiaryText)', fontWeight: 700 }}>
                    第 {String(lesson.number).padStart(2, '0')} 课 · {lesson.trackLabel}
                  </span>
                  <span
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
          {filteredLessons.length === 0 && (
            <div style={{ padding: 16, color: 'var(--color-TertiaryText)', fontSize: 12 }}>
              未找到匹配课程，可清空关键词恢复全部 12 节课程。
            </div>
          )}
        </aside>

        <article className="ac-reader" aria-label="课程正文">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="bn-badge-tag">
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
            <button
              type="button"
              className={isCompleted ? 'bn-btn-gray' : 'bn-btn-yellow'}
              onClick={() => toggleCompleted(activeLesson.id)}
            >
              {isCompleted ? '已学完（点击取消）' : '标记本课已学完'}
            </button>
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
                    onClick={() =>
                      setQuizSelection((prev) => ({ ...prev, [activeLesson.id]: idx }))
                    }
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
                }}
              >
                {selectedQuizIdx === activeLesson.quiz.correctIndex ? '回答正确：' : '解析提示：'}
                {activeLesson.quiz.explanation}
              </div>
            )}
          </div>

          {/* Practice Action + Prev/Next Navigation */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', paddingTop: 6 }}>
            <button
              type="button"
              className="bn-btn-yellow"
              onClick={() => onNavigateTarget(activeLesson.practiceTarget)}
            >
              {activeLesson.practiceLabel}
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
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
