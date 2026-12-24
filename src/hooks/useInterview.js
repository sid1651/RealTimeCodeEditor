import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import ACTIONS from '../Actions';
import { getInterview } from '../utils/interviewApi';

const INTERVIEW_STATE_EVENT = 'interview-state';
const INTERVIEW_ALERT_EVENT = 'interview-alert';
// The clock is announced only to people already in the room. Someone who was
// waiting to be let in, or whose connection dropped, asks again on these.
const MISSED_START_EVENTS = [ACTIONS.JOIN_APPROVED, ACTIONS.JOINED];
const READY_CHECK_MS = 10000;

// What a room page needs to know about interview mode: whether this room is
// an interview, whether you are the interviewer, the clock, and whether the
// editor must be read-only for you. Rooms that are not interviews get
// { isInterview: false } and nothing changes for them.
//
// `room` is the room as getRoomById returned it (or null while loading);
// `socketRef` is the room's /js socket, which hears when the clock starts
// or stops.
const useInterview = ({ roomId, room, socketRef }) => {
  const [state, setState] = useState({ interview: null, isInterviewer: false, private: null });
  const [now, setNow] = useState(() => Date.now());
  const clockOffsetRef = useRef(0);
  const isInterviewerRef = useRef(false);
  isInterviewerRef.current = state.isInterviewer;
  const isInterview = Boolean(room?.interview?.enabled);

  const apply = useCallback((interview) => {
    if (!interview) return;
    if (interview.serverNow) {
      clockOffsetRef.current = new Date(interview.serverNow).getTime() - Date.now();
    }
    setState((current) => ({
      ...current,
      // A broadcast leaves the statement out until the clock starts; keep
      // the interviewer's own copy.
      interview: {
        ...interview,
        problemStatement: interview.problemStatement || current.interview?.problemStatement || '',
      },
    }));
  }, []);

  const refresh = useCallback(async () => {
    if (!roomId || !isInterview) return;
    try {
      const data = await getInterview(roomId);
      if (data.interview?.serverNow) {
        clockOffsetRef.current = new Date(data.interview.serverNow).getTime() - Date.now();
      }
      setState({ interview: data.interview, isInterviewer: Boolean(data.isInterviewer), private: data.private || null });
    } catch (error) {
      console.error('Failed to load the interview', error);
    }
  }, [isInterview, roomId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The socket appears after the page joins the room; attach when it does.
  useEffect(() => {
    if (!isInterview) return undefined;
    let attached = null;
    const onState = (payload) => {
      if (payload?.roomId && payload.roomId !== roomId) return;
      apply(payload?.interview);
      // The candidate only receives the statement once the clock runs.
      if (payload?.interview?.status === 'live') refresh();
    };
    // The interviewer hears when the candidate leaves full screen.
    const onAlert = (payload) => {
      if (payload?.roomId && payload.roomId !== roomId) return;
      if (payload?.type !== 'fullscreen-exit' || !isInterviewerRef.current) return;
      toast(payload.reason === 'refused'
        ? 'The candidate’s browser did not allow full screen.'
        : `The candidate left full screen (${payload.count}×).`, { icon: '⚠️' });
      setState((current) => {
        if (!current.isInterviewer) return current;
        return {
          ...current,
          private: {
            ...(current.private || {}),
            fullscreenExits: [...(current.private?.fullscreenExits || []), payload.at],
          },
        };
      });
    };
    // Only the candidate can be locked out by a missed start; the interviewer
    // may be in the middle of writing notes, so leave their copy alone.
    const onMaybeMissed = () => {
      if (!isInterviewerRef.current) refresh();
    };
    const attach = () => {
      const socket = socketRef?.current;
      if (socket === attached) return;
      attached?.off(INTERVIEW_STATE_EVENT, onState);
      attached?.off(INTERVIEW_ALERT_EVENT, onAlert);
      MISSED_START_EVENTS.forEach((event) => attached?.off(event, onMaybeMissed));
      attached = socket || null;
      attached?.on(INTERVIEW_STATE_EVENT, onState);
      attached?.on(INTERVIEW_ALERT_EVENT, onAlert);
      MISSED_START_EVENTS.forEach((event) => attached?.on(event, onMaybeMissed));
    };
    attach();
    const timer = setInterval(attach, 1000);
    return () => {
      clearInterval(timer);
      attached?.off(INTERVIEW_STATE_EVENT, onState);
      attached?.off(INTERVIEW_ALERT_EVENT, onAlert);
      MISSED_START_EVENTS.forEach((event) => attached?.off(event, onMaybeMissed));
    };
  }, [apply, isInterview, refresh, roomId, socketRef]);

  const interview = state.interview || (isInterview ? room.interview : null);
  const endsAtMs = interview?.endsAt ? new Date(interview.endsAt).getTime() : null;
  const isLive = interview?.status === 'live';

  // While waiting for the start, also check now and then, so a candidate can
  // never sit in front of a locked editor while the clock runs.
  const isWaiting = isInterview && !state.isInterviewer && interview?.status === 'ready';
  useEffect(() => {
    if (!isWaiting) return undefined;
    const timer = setInterval(refresh, READY_CHECK_MS);
    return () => clearInterval(timer);
  }, [isWaiting, refresh]);

  // Tick once a second while the clock runs.
  useEffect(() => {
    if (!isLive) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isLive]);

  return useMemo(() => {
    if (!isInterview || !interview) {
      return { isInterview: false, isInterviewer: false, isLocked: false, hidesAI: false };
    }
    // `now` only re-renders once a second; read the clock itself here.
    const serverNow = Math.max(now, Date.now()) + clockOffsetRef.current;
    const remainingMs = isLive && endsAtMs ? Math.max(0, endsAtMs - serverNow) : null;
    const status = isLive && remainingMs === 0 ? 'ended' : interview.status;
    const isInterviewer = state.isInterviewer;
    return {
      isInterview: true,
      isInterviewer,
      interview: { ...interview, status },
      status,
      remainingMs,
      // The candidate edits only while the clock runs.
      isLocked: !isInterviewer && status !== 'live',
      // No room AI or agents for the candidate.
      hidesAI: !isInterviewer,
      private: state.private,
      setPrivate: (update) => setState((current) => ({
        ...current,
        private: { ...(current.private || {}), ...(typeof update === 'function' ? update(current.private || {}) : update) },
      })),
      applyInterview: apply,
      refresh,
    };
  }, [apply, endsAtMs, interview, isInterview, isLive, now, refresh, state.isInterviewer, state.private]);
};

export default useInterview;
