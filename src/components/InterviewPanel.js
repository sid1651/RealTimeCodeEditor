import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import {
  Check,
  ChevronRight,
  Clock3,
  Copy,
  FileText,
  History,
  LockKeyhole,
  PanelLeftOpen,
  Maximize,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Save,
  Square,
  Trash2,
} from '../icons';
import {
  RECOMMENDATIONS,
  SCORECARD_AREAS,
  endInterview,
  getInterviewReplay,
  reportFullscreenExit,
  runInterviewTests,
  saveInterviewNotes,
  saveInterviewScorecard,
  startInterview,
  updateInterview,
} from '../utils/interviewApi';
import InterviewCall from './InterviewCall';
import useInterviewCall from '../hooks/useInterviewCall';
import { isOnlyYouTwice } from '../utils/interviewPeople';
import './InterviewPanel.css';

const errorMessage = (error, fallback) => error?.response?.data?.message || error?.message || fallback;

export const formatClock = (ms) => {
  if (ms === null || ms === undefined) return '--:--';
  const totalSeconds = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
};

const STATUS_LABEL = { ready: 'Not started', live: 'Live', ended: 'Ended' };

const Clock = ({ interview }) => {
  const { status, remainingMs } = interview;
  const ms = status === 'live' ? remainingMs : status === 'ready' ? interview.interview.durationMinutes * 60000 : 0;
  const tone = status === 'ended' ? 'ended' : status === 'live' && remainingMs < 5 * 60000 ? 'low' : status;
  return (
    <div className={`interviewClock is-${tone}`} role="timer" aria-live="off">
      <Clock3 size={14} />
      <span className="interviewClockTime">{formatClock(ms)}</span>
      <span className="interviewClockStatus">{STATUS_LABEL[status] || status}</span>
    </div>
  );
};

// ----- Problem -----

const ProblemTab = ({ roomId, interview }) => {
  const { isInterviewer, status } = interview;
  const data = interview.interview;
  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState({ problemTitle: '', problemStatement: '', durationMinutes: 45 });
  const [isSaving, setIsSaving] = useState(false);

  const startEditing = () => {
    setForm({
      problemTitle: data.problemTitle || '',
      problemStatement: data.problemStatement || '',
      durationMinutes: data.durationMinutes || 45,
    });
    setIsEditing(true);
  };

  const save = async (event) => {
    event.preventDefault();
    setIsSaving(true);
    try {
      const result = await updateInterview(roomId, { ...form, durationMinutes: Number(form.durationMinutes) });
      interview.applyInterview(result.interview);
      setIsEditing(false);
      toast.success('Problem saved.');
    } catch (error) {
      toast.error(errorMessage(error, 'Could not save the problem.'));
    } finally {
      setIsSaving(false);
    }
  };

  if (isEditing) {
    return (
      <form className="interviewForm" onSubmit={save}>
        <label>
          Problem title
          <input value={form.problemTitle} onChange={(event) => setForm({ ...form, problemTitle: event.target.value })} maxLength={160} />
        </label>
        <label>
          Statement
          <textarea
            value={form.problemStatement}
            onChange={(event) => setForm({ ...form, problemStatement: event.target.value })}
            rows={12}
          />
        </label>
        <label>
          Time limit (minutes)
          <input
            type="number"
            min={1}
            max={600}
            value={form.durationMinutes}
            onChange={(event) => setForm({ ...form, durationMinutes: event.target.value })}
            disabled={status === 'ended'}
          />
        </label>
        <div className="interviewFormActions">
          <button type="button" className="btn-outline" onClick={() => setIsEditing(false)}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={isSaving}>
            <Save size={14} /> {isSaving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="interviewProblem">
      <div className="interviewProblemHead">
        <h3>{data.problemTitle || 'Problem'}</h3>
        {isInterviewer ? (
          <button type="button" className="interviewIconBtn" onClick={startEditing} title="Edit the problem">
            <Pencil size={14} />
          </button>
        ) : null}
      </div>
      {data.problemStatement ? (
        <div className="interviewStatement">{data.problemStatement}</div>
      ) : (
        <p className="interviewMuted">
          {status === 'ready'
            ? 'The problem appears here when the interviewer starts the clock.'
            : 'No statement.'}
        </p>
      )}
      {!isInterviewer && status === 'ended' ? (
        <p className="interviewNotice"><LockKeyhole size={14} /> Time is up. The editor is now read-only.</p>
      ) : null}
      {!isInterviewer && status === 'ready' ? (
        <p className="interviewNotice"><Clock3 size={14} /> You have {data.durationMinutes} minutes once it starts, in full screen. The assistant is off for this interview.</p>
      ) : null}
    </div>
  );
};

// ----- Notes (interviewer only) -----

const NotesTab = ({ roomId, interview }) => {
  const [notes, setNotes] = useState(interview.private?.notes || '');
  const [saveState, setSaveState] = useState('saved');
  const dirtyRef = useRef(false);
  const loadedRef = useRef(false);

  useEffect(() => {
    if (!loadedRef.current && interview.private) {
      loadedRef.current = true;
      setNotes(interview.private.notes || '');
    }
  }, [interview.private]);

  useEffect(() => {
    if (!dirtyRef.current) return undefined;
    const timer = setTimeout(async () => {
      try {
        setSaveState('saving');
        await saveInterviewNotes(roomId, notes);
        dirtyRef.current = false;
        setSaveState('saved');
      } catch (error) {
        setSaveState('error');
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [notes, roomId]);

  return (
    <div className="interviewNotes">
      <p className="interviewMuted">Private to you. The candidate never sees these.</p>
      <textarea
        value={notes}
        onChange={(event) => {
          dirtyRef.current = true;
          setSaveState('unsaved');
          setNotes(event.target.value);
        }}
        placeholder="What did they ask? How did they approach it? Anything to follow up on…"
        aria-label="Interviewer notes"
      />
      <span className={`interviewSaveState is-${saveState}`}>
        {{ saved: 'Saved', saving: 'Saving…', unsaved: 'Editing…', error: 'Not saved — retrying on the next change' }[saveState]}
      </span>
    </div>
  );
};

// ----- Tests (interviewer only) -----

const TestsTab = ({ roomId, interview, language }) => {
  const [tests, setTests] = useState(() => interview.private?.tests || []);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const lastRun = interview.private?.lastRun;
  const resultsById = useMemo(
    () => Object.fromEntries((lastRun?.results || []).map((result) => [result.testId, result])),
    [lastRun]
  );

  useEffect(() => {
    if (!isDirty && interview.private?.tests) setTests(interview.private.tests);
  }, [interview.private, isDirty]);

  const change = (index, key, value) => {
    setIsDirty(true);
    setTests((current) => current.map((test, i) => (i === index ? { ...test, [key]: value } : test)));
  };

  const save = async () => {
    setIsSaving(true);
    try {
      const result = await updateInterview(roomId, { tests });
      interview.setPrivate({ tests: result.private.tests });
      setTests(result.private.tests);
      setIsDirty(false);
      return true;
    } catch (error) {
      toast.error(errorMessage(error, 'Could not save the tests.'));
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const run = async () => {
    if (isDirty && !(await save())) return;
    setIsRunning(true);
    try {
      const result = await runInterviewTests(roomId);
      interview.setPrivate({ lastRun: result.lastRun });
      toast[result.passed === result.total ? 'success' : 'error'](`${result.passed} of ${result.total} tests passed.`);
    } catch (error) {
      toast.error(errorMessage(error, 'Could not run the tests.'));
    } finally {
      setIsRunning(false);
    }
  };

  const passed = (lastRun?.results || []).filter((result) => result.passed).length;

  return (
    <div className="interviewTests">
      <p className="interviewMuted">
        Hidden from the candidate. Each test runs the room’s code with the input as stdin and compares the output.
        {language === 'react' ? ' React rooms have no program output, so tests cannot run here.' : ''}
      </p>

      {tests.map((test, index) => {
        const result = resultsById[test.testId];
        return (
          <div key={test.testId || index} className={`interviewTest ${result ? `is-${result.status}` : ''}`}>
            <div className="interviewTestHead">
              <input
                className="interviewTestName"
                value={test.name}
                onChange={(event) => change(index, 'name', event.target.value)}
                aria-label="Test name"
              />
              {result ? <span className={`interviewTestBadge is-${result.status}`}>{result.status}</span> : null}
              <button
                type="button"
                className="interviewIconBtn"
                title="Remove this test"
                onClick={() => {
                  setIsDirty(true);
                  setTests((current) => current.filter((_, i) => i !== index));
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
            <div className="interviewTestFields">
              <label>
                Input
                <textarea rows={2} value={test.input} onChange={(event) => change(index, 'input', event.target.value)} spellCheck={false} />
              </label>
              <label>
                Expected output
                <textarea rows={2} value={test.expectedOutput} onChange={(event) => change(index, 'expectedOutput', event.target.value)} spellCheck={false} />
              </label>
            </div>
            {result && !result.passed ? (
              <pre className="interviewTestOutput">{result.error ? `Error: ${result.error}` : `Got:\n${result.output || '(no output)'}`}</pre>
            ) : null}
          </div>
        );
      })}

      <div className="interviewFormActions">
        <button
          type="button"
          className="btn-outline"
          onClick={() => {
            setIsDirty(true);
            setTests((current) => [...current, { name: `Test ${current.length + 1}`, input: '', expectedOutput: '' }]);
          }}
        >
          <Plus size={14} /> Add test
        </button>
        {isDirty ? (
          <button type="button" className="btn-outline" onClick={save} disabled={isSaving}>
            <Save size={14} /> {isSaving ? 'Saving…' : 'Save'}
          </button>
        ) : null}
        <button type="button" className="btn-primary" onClick={run} disabled={isRunning || !tests.length || language === 'react'}>
          <Play size={14} /> {isRunning ? 'Running…' : 'Run tests'}
        </button>
      </div>

      {lastRun ? (
        <p className="interviewMuted">
          Last run {new Date(lastRun.at).toLocaleTimeString()}: <strong>{passed} / {lastRun.results.length} passed</strong>
        </p>
      ) : null}
    </div>
  );
};

// ----- Review: replay + scorecard (interviewer only) -----

// The files a frame of room code holds, by display name.
const filesFromCode = (code = {}, language) => {
  const parse = (raw) => {
    try {
      const value = JSON.parse(raw);
      return value && typeof value === 'object' ? value : null;
    } catch {
      return null;
    }
  };
  if (language === 'python' || language === 'c' || language === 'cpp') {
    const legacy = { python: 'main.py', c: 'main.c', cpp: 'main.cpp' }[language];
    const files = (code.projectFiles && parse(code.projectFiles)) || { [legacy]: code[language] || '' };
    return Object.fromEntries(Object.entries(files).filter(([path, content]) => !path.endsWith('/') && typeof content === 'string' && !content.startsWith('data:')));
  }
  if (language === 'react') {
    const files = (code.reactFiles && parse(code.reactFiles)) || { 'App.jsx': code.react || '', 'styles.css': code.reactCss || '' };
    return Object.fromEntries(Object.entries(files).filter(([path, content]) => !path.endsWith('/') && typeof content === 'string' && !content.startsWith('data:')));
  }
  return { 'index.html': code.html || '', 'style.css': code.css || '', 'script.js': code.javascript || '' };
};

const ReplayModal = ({ roomId, language, startedAt, onClose }) => {
  const [frames, setFrames] = useState(null);
  const [index, setIndex] = useState(0);
  const [path, setPath] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getInterviewReplay(roomId)
      .then((data) => {
        if (cancelled) return;
        setFrames(data.frames || []);
        setIndex(0);
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(errorMessage(error, 'Could not load the replay.'));
          setFrames([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  useEffect(() => {
    if (!isPlaying || !frames?.length) return undefined;
    const timer = setInterval(() => {
      setIndex((current) => {
        if (current >= frames.length - 1) {
          setIsPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, 600);
    return () => clearInterval(timer);
  }, [frames, isPlaying]);

  const frame = frames?.[index];
  const files = useMemo(() => (frame ? filesFromCode(frame.code, language) : {}), [frame, language]);
  const paths = Object.keys(files);
  const shownPath = paths.includes(path) ? path : (paths.find((item) => /^(main\.|src\/App|script\.js)/.test(item)) || paths[0] || '');
  const startMs = startedAt ? new Date(startedAt).getTime() : (frames?.[0] ? new Date(frames[0].at).getTime() : 0);
  const offset = frame ? new Date(frame.at).getTime() - startMs : 0;

  return (
    <>
      <div className="dashboardModalBackdrop" onClick={onClose} />
      <div className="dashboardModal interviewReplay" role="dialog" aria-label="Code replay">
        <div className="dashboardModalHead">
          <div>
            <p className="dashboardEyebrow">Interview</p>
            <h3>Code replay</h3>
          </div>
          <button type="button" className="dashboardIconBtn" onClick={onClose} aria-label="Close">×</button>
        </div>

        {frames === null ? (
          <p className="interviewMuted">Loading…</p>
        ) : !frames.length ? (
          <p className="interviewMuted">Nothing recorded yet. Code changes are recorded while the clock runs.</p>
        ) : (
          <>
            <div className="interviewReplayBar">
              <button
                type="button"
                className="btn-outline"
                onClick={() => {
                  if (index >= frames.length - 1) setIndex(0);
                  setIsPlaying((value) => !value);
                }}
              >
                {isPlaying ? <Square size={14} /> : <Play size={14} />} {isPlaying ? 'Pause' : 'Play'}
              </button>
              <input
                type="range"
                min={0}
                max={frames.length - 1}
                value={index}
                onChange={(event) => {
                  setIsPlaying(false);
                  setIndex(Number(event.target.value));
                }}
                aria-label="Replay position"
              />
              <span className="interviewReplayPos">
                {index + 1} / {frames.length} · +{formatClock(Math.max(0, offset))}
              </span>
            </div>
            <div className="interviewReplayMeta">
              <select value={shownPath} onChange={(event) => setPath(event.target.value)} aria-label="File">
                {paths.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
              <span className="interviewMuted">
                {frame.by ? `${frame.by} · ` : ''}{new Date(frame.at).toLocaleTimeString()}
                {index > 0 && frame.changed?.length ? ` · changed ${frame.changed.join(', ')}` : ''}
              </span>
            </div>
            <pre className="interviewReplayCode">{files[shownPath] ?? ''}</pre>
          </>
        )}
      </div>
    </>
  );
};

const ScorecardForm = ({ roomId, interview }) => {
  const saved = interview.private?.scorecard;
  const [ratings, setRatings] = useState(() => {
    const byArea = Object.fromEntries((saved?.ratings || []).map((rating) => [rating.area, rating.score]));
    return SCORECARD_AREAS.map((area) => ({ area, score: byArea[area] || 0 }));
  });
  const [recommendation, setRecommendation] = useState(saved?.recommendation || '');
  const [notes, setNotes] = useState(saved?.notes || '');
  const [isSaving, setIsSaving] = useState(false);
  const loadedRef = useRef(Boolean(saved));

  useEffect(() => {
    if (loadedRef.current || !interview.private?.scorecard) return;
    loadedRef.current = true;
    const card = interview.private.scorecard;
    const byArea = Object.fromEntries((card.ratings || []).map((rating) => [rating.area, rating.score]));
    setRatings(SCORECARD_AREAS.map((area) => ({ area, score: byArea[area] || 0 })));
    setRecommendation(card.recommendation || '');
    setNotes(card.notes || '');
  }, [interview.private]);

  const save = async (event) => {
    event.preventDefault();
    setIsSaving(true);
    try {
      const result = await saveInterviewScorecard(roomId, {
        ratings: ratings.filter((rating) => rating.score > 0),
        recommendation,
        notes,
      });
      interview.setPrivate({ scorecard: result.scorecard });
      toast.success('Scorecard saved.');
    } catch (error) {
      toast.error(errorMessage(error, 'Could not save the scorecard.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form className="interviewScorecard" onSubmit={save}>
      {ratings.map((rating, index) => (
        <div key={rating.area} className="interviewRating">
          <span>{rating.area}</span>
          <div className="interviewRatingScale" role="radiogroup" aria-label={rating.area}>
            {[1, 2, 3, 4, 5].map((score) => (
              <button
                key={score}
                type="button"
                role="radio"
                aria-checked={rating.score === score}
                className={rating.score >= score ? 'is-on' : ''}
                onClick={() => setRatings((current) => current.map((item, i) => (i === index ? { ...item, score } : item)))}
              >
                {score}
              </button>
            ))}
          </div>
        </div>
      ))}
      <label>
        Recommendation
        <select value={recommendation} onChange={(event) => setRecommendation(event.target.value)}>
          <option value="">No decision yet</option>
          {RECOMMENDATIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label>
        Summary
        <textarea rows={4} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Strengths, concerns, and why." />
      </label>
      <div className="interviewFormActions">
        {saved?.savedAt ? <span className="interviewMuted">Saved {new Date(saved.savedAt).toLocaleString()}</span> : null}
        <button type="submit" className="btn-primary" disabled={isSaving}>
          <Check size={14} /> {isSaving ? 'Saving…' : 'Save scorecard'}
        </button>
      </div>
    </form>
  );
};

const ReviewTab = ({ roomId, interview, language }) => {
  const [isReplayOpen, setIsReplayOpen] = useState(false);
  return (
    <div className="interviewReview">
      <div className="interviewReviewReplay">
        <div>
          <strong>Replay</strong>
          <p className="interviewMuted">Step through how the code changed while the clock ran.</p>
        </div>
        <button type="button" className="btn-outline" onClick={() => setIsReplayOpen(true)} disabled={interview.status === 'ready'}>
          <History size={14} /> Open replay
        </button>
      </div>
      <h4>Scorecard</h4>
      <ScorecardForm roomId={roomId} interview={interview} />
      {isReplayOpen ? (
        <ReplayModal
          roomId={roomId}
          language={language}
          startedAt={interview.interview.startedAt}
          onClose={() => setIsReplayOpen(false)}
        />
      ) : null}
    </div>
  );
};

// ----- Candidate: full screen while the clock runs -----

const fullscreenSupported = () => typeof document !== 'undefined'
  && Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen);

const isFullscreen = () => Boolean(document.fullscreenElement);
const FULLSCREEN_ANSWER_MS = 5000;

// While the interview is live the candidate works in full screen. Browsers
// only enter full screen from a click, so a cover asks for it; leaving full
// screen brings the cover back and tells the interviewer.
const CandidateFullscreenGate = ({ roomId, status, durationMinutes }) => {
  const [inFullscreen, setInFullscreen] = useState(() => (typeof document !== 'undefined' ? isFullscreen() : false));
  // Set when the browser refused full screen: the candidate may go on in the
  // window, and the interviewer is told.
  const [refused, setRefused] = useState(false);
  const [continued, setContinued] = useState(false);
  const refusalReportedRef = useRef(false);
  const noAnswerTimerRef = useRef(null);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => () => clearTimeout(noAnswerTimerRef.current), []);

  useEffect(() => {
    const onChange = () => {
      const now = isFullscreen();
      setInFullscreen(now);
      if (!now && statusRef.current === 'live') {
        reportFullscreenExit(roomId).catch(() => {});
      }
      if (now) setContinued(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [roomId]);

  // When time is up, leave full screen for them.
  useEffect(() => {
    if (status === 'ended' && isFullscreen()) {
      document.exitFullscreen?.().catch(() => {});
    }
  }, [status]);

  if (status !== 'live' || inFullscreen || continued || !fullscreenSupported()) return null;

  const reportRefused = () => {
    if (refusalReportedRef.current) return;
    refusalReportedRef.current = true;
    reportFullscreenExit(roomId, 'refused').catch(() => {});
  };

  const enter = () => {
    // Some browsers never answer; do not leave the candidate stuck here.
    clearTimeout(noAnswerTimerRef.current);
    noAnswerTimerRef.current = setTimeout(() => setRefused(true), FULLSCREEN_ANSWER_MS);
    document.documentElement.requestFullscreen().then(
      () => clearTimeout(noAnswerTimerRef.current),
      () => {
        clearTimeout(noAnswerTimerRef.current);
        reportRefused();
        setRefused(true);
      },
    );
  };

  const continueInWindow = () => {
    reportRefused();
    setContinued(true);
  };

  return (
    <div className="interviewGate" role="dialog" aria-modal="true" aria-label="Enter full screen">
      <div className="interviewGateCard">
        <span className="interviewBadge"><FileText size={12} /> Interview</span>
        <h2>The interview is running</h2>
        <p>
          Work in full screen until the {durationMinutes}-minute clock ends. Leaving full screen
          is shown to your interviewer.
        </p>
        <div className="interviewGateActions">
          <button type="button" className="btn-primary" onClick={enter} autoFocus>
            <Maximize size={16} /> Enter full screen
          </button>
          {refused ? (
            <button type="button" className="btn-outline" onClick={continueInWindow}>
              Continue in this window
            </button>
          ) : null}
        </div>
        {refused ? (
          <p className="interviewGateNote" role="status">
            Your browser did not allow full screen. You can try again or continue in this window;
            your interviewer has been told.
          </p>
        ) : null}
      </div>
    </div>
  );
};

// ----- The panel -----

const Panel = ({ roomId, interview, language, roomUrl, socketRef, clients, onOpenChat, hasUnreadChat = false }) => {
  const [tab, setTab] = useState('problem');
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const { isInterviewer, status } = interview;
  const endedTabSetRef = useRef(false);
  const call = useInterviewCall({ roomId, socketRef, isInterviewer });

  // When the interview ends, take the interviewer to the scorecard once.
  useEffect(() => {
    if (isInterviewer && status === 'ended' && !endedTabSetRef.current) {
      endedTabSetRef.current = true;
      setTab('review');
    }
  }, [isInterviewer, status]);

  const act = useCallback(async (action, done) => {
    setIsBusy(true);
    try {
      const result = await action(roomId);
      interview.applyInterview(result.interview);
      if (done) toast.success(done);
    } catch (error) {
      toast.error(errorMessage(error, 'That did not work.'));
    } finally {
      setIsBusy(false);
    }
  }, [interview, roomId]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(roomUrl || window.location.href.split('?')[0]);
      toast.success('Candidate link copied.');
    } catch {
      toast.error('Could not copy the link.');
    }
  };

  // The candidate has no side panel, where everyone else finds the chat.
  const chatButton = !isInterviewer && onOpenChat ? (
    <button type="button" className="btn-outline interviewChatBtn" onClick={onOpenChat} title={hasUnreadChat ? 'Chat (new message)' : 'Chat'}>
      <MessageSquare size={14} /> <span className="interviewChatLabel">Chat</span>
      {hasUnreadChat ? <span className="unreadDot" /> : null}
    </button>
  ) : null;

  if (isCollapsed) {
    return (
      <>
      <InterviewCall call={call} floating />
      <aside className="interviewPanel is-collapsed" aria-label="Interview">
        <button type="button" className="interviewIconBtn" onClick={() => setIsCollapsed(false)} title="Show the interview panel">
          <PanelLeftOpen size={16} />
        </button>
        <Clock interview={interview} />
        {chatButton}
      </aside>
      </>
    );
  }

  const tabs = isInterviewer
    ? [['problem', 'Problem'], ['notes', 'Notes'], ['tests', 'Tests'], ['review', 'Review']]
    : [];

  return (
    <>
    {!isInterviewer ? (
      <CandidateFullscreenGate roomId={roomId} status={status} durationMinutes={interview.interview.durationMinutes} />
    ) : null}
    <aside className="interviewPanel" aria-label="Interview">
      <header className="interviewPanelHead">
        <div className="interviewPanelTitle">
          <span className="interviewBadge"><FileText size={12} /> Interview</span>
          <span className="interviewRole">{isInterviewer ? 'You are the interviewer' : 'Candidate'}</span>
          {chatButton}
          <button type="button" className="interviewIconBtn" onClick={() => setIsCollapsed(true)} title="Hide the panel">
            <ChevronRight size={14} />
          </button>
        </div>
        <Clock interview={interview} />
        {isInterviewer && interview.private?.fullscreenExits?.length ? (
          <p className="interviewAlert" role="status">
            Candidate out of full screen {interview.private.fullscreenExits.length}×
            {' '}(last {new Date(interview.private.fullscreenExits[interview.private.fullscreenExits.length - 1]).toLocaleTimeString()})
          </p>
        ) : null}
        {isInterviewer ? (
          <div className="interviewControls">
            {status === 'ready' ? (
              <button type="button" className="btn-primary" disabled={isBusy} onClick={() => act(startInterview, 'The clock is running.')}>
                <Play size={14} /> Start interview
              </button>
            ) : null}
            {status === 'live' ? (
              <button
                type="button"
                className="btn-outline interviewEndBtn"
                disabled={isBusy}
                onClick={() => {
                  if (window.confirm('End the interview now? The candidate’s editor becomes read-only.')) {
                    act(endInterview, 'Interview ended.');
                  }
                }}
              >
                <Square size={14} /> End now
              </button>
            ) : null}
            <button type="button" className="btn-outline" onClick={copyLink} title="Send this link to the candidate; you admit them when they arrive.">
              <Copy size={14} /> Candidate link
            </button>
          </div>
        ) : null}
        {tabs.length ? (
          <nav className="interviewTabs" role="tablist">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={tab === key ? 'is-active' : ''}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </nav>
        ) : null}
      </header>

      {isInterviewer && status !== 'ended' && isOnlyYouTwice(clients) ? (
        <p className="interviewNotice interviewSameAccount" role="status">
          You have this interview open twice with your own account, so there is no candidate yet.
          To try it as the candidate, sign in with a different account in another browser or a private window.
        </p>
      ) : null}

      <InterviewCall call={call} />

      <div className="interviewPanelBody">
        {tab === 'problem' || !isInterviewer ? <ProblemTab roomId={roomId} interview={interview} /> : null}
        {isInterviewer && tab === 'notes' ? <NotesTab roomId={roomId} interview={interview} /> : null}
        {isInterviewer && tab === 'tests' ? <TestsTab roomId={roomId} interview={interview} language={language} /> : null}
        {isInterviewer && tab === 'review' ? <ReviewTab roomId={roomId} interview={interview} language={language} /> : null}
      </div>
    </aside>
    </>
  );
};

// Which side of the call you are on depends on being the interviewer, which is
// known once the interview has loaded.
const InterviewPanel = (props) => (
  <Panel key={props.interview.isInterviewer ? 'interviewer' : 'candidate'} {...props} />
);

export default InterviewPanel;
