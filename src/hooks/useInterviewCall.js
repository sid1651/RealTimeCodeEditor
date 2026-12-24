import { useCallback, useEffect, useRef, useState } from 'react';
import { v4 as uuidV4 } from 'uuid';
import { toast } from 'react-hot-toast';

// The interviewer and the candidate talk over video or voice while they work.
// Sound and picture go straight between the two browsers (WebRTC); the room's
// /js socket only passes the messages they need to find each other
// (utils/interviewCalls.js on the server).
//
// The interviewer's browser always makes the offer, so the two never offer at
// the same time. Microphone and camera can be switched on and off without a
// new offer: both sides keep one audio and one video slot open for the call.

const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const VIDEO = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 }, facingMode: 'user' };
const ATTACH_EVERY_MS = 1000;
// When the room lost track of the other person (a server restart, a network
// blip) but we still hear them, give them this long to come back.
const KEEP_PEER_MS = 12 * 1000;
const RENEW_AFTER_MS = 2500;

const canCall = () => typeof window !== 'undefined'
  && Boolean(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia);

export const mediaErrorMessage = (error, device = 'microphone') => {
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
    return `Allow the ${device} for this site in your browser, then try again.`;
  }
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return `No ${device} was found.`;
  if (error?.name === 'NotReadableError') return `Another app is using your ${device}.`;
  return `Could not start the ${device}.`;
};

const stopStream = (stream) => stream?.getTracks().forEach((track) => track.stop());

// With a camera, a missing or blocked camera still leaves a voice call.
const openMedia = async (withVideo) => {
  if (withVideo) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: AUDIO, video: VIDEO });
    } catch (error) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO });
      toast(`${mediaErrorMessage(error, 'camera')} You joined with voice only.`, { icon: '🎙️' });
      return stream;
    }
  }
  return navigator.mediaDevices.getUserMedia({ audio: AUDIO });
};

const useInterviewCall = ({ roomId, socketRef, isInterviewer }) => {
  const myRole = isInterviewer ? 'interviewer' : 'candidate';
  const [participants, setParticipants] = useState([]);
  const [phase, setPhase] = useState('idle'); // idle | joining | joined
  const [link, setLink] = useState('waiting'); // waiting | connecting | connected | reconnecting | failed
  const [media, setMedia] = useState({ audio: false, video: false });
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);

  const callRef = useRef(null); // { callId, stream, iceServers }
  const peerRef = useRef(null); // { pc, callId, session, candidates }
  const mediaRef = useRef(media);
  const socketNowRef = useRef(null);
  const joiningRef = useRef(false);
  const waitRef = useRef(null);
  const closedRef = useRef(false); // the page is gone
  // Messages are handled strictly one after another.
  const queueRef = useRef(Promise.resolve());

  const send = useCallback((event, payload = {}) => {
    socketNowRef.current?.emit(event, { roomId, ...payload });
  }, [roomId]);

  const changeMedia = useCallback((next) => {
    mediaRef.current = next;
    setMedia(next);
    if (callRef.current) send('call-media', { media: next });
  }, [send]);

  const closePeer = useCallback(() => {
    const peer = peerRef.current;
    peerRef.current = null;
    if (peer) {
      peer.pc.onicecandidate = null;
      peer.pc.ontrack = null;
      peer.pc.onconnectionstatechange = null;
      peer.pc.close();
    }
    setRemoteStream(null);
  }, []);

  const hangUp = useCallback(({ tell = true } = {}) => {
    const call = callRef.current;
    callRef.current = null;
    clearTimeout(waitRef.current);
    if (call && tell) send('call-leave');
    closePeer();
    stopStream(call?.stream);
    mediaRef.current = { audio: false, video: false };
    setMedia(mediaRef.current);
    setLocalStream(null);
    setPhase('idle');
    setLink('waiting');
  }, [closePeer, send]);

  const localTrack = (kind) => callRef.current?.stream.getTracks().find((track) => track.kind === kind) || null;

  // Every connection has a session name, so messages about an earlier one are
  // never applied to the current one.
  const signal = useCallback((data) => {
    const peer = peerRef.current;
    if (peer) send('call-signal', { toCallId: peer.callId, data: { ...data, session: peer.session } });
  }, [send]);

  // The candidate's way to ask the interviewer's browser for a new connection.
  const askToRenew = useCallback((callId) => {
    send('call-signal', { toCallId: callId, data: { renew: true } });
  }, [send]);

  const offer = useCallback(async (options) => {
    const peer = peerRef.current;
    if (!peer) return;
    await peer.pc.setLocalDescription(await peer.pc.createOffer(options));
    signal({ description: peer.pc.localDescription });
  }, [signal]);

  const openPeer = useCallback(async (peerCallId, session = uuidV4()) => {
    closePeer();
    const pc = new RTCPeerConnection({ iceServers: callRef.current.iceServers });
    const peer = { pc, callId: peerCallId, session, candidates: [] };
    peerRef.current = peer;
    setLink('connecting');

    pc.onicecandidate = ({ candidate }) => { if (candidate) signal({ candidate }); };
    pc.ontrack = ({ track }) => {
      // A new stream object, so the player picks up the added track.
      setRemoteStream((current) => new MediaStream([
        ...(current?.getTracks().filter((item) => item.kind !== track.kind) || []),
        track,
      ]));
    };
    pc.onconnectionstatechange = () => {
      if (peerRef.current !== peer) return;
      const state = pc.connectionState;
      if (state === 'connected') {
        peer.restarts = 0;
        setLink('connected');
      } else if (state === 'disconnected') setLink('reconnecting');
      else if (state === 'failed') {
        // Try a new route twice before saying it failed.
        peer.restarts = (peer.restarts || 0) + 1;
        if (peer.restarts > 2) {
          setLink('failed');
          return;
        }
        setLink('reconnecting');
        if (isInterviewer) offer({ iceRestart: true }).catch(() => setLink('failed'));
      }
    };

    if (isInterviewer) {
      pc.addTransceiver(localTrack('audio') || 'audio', { direction: 'sendrecv' });
      pc.addTransceiver(localTrack('video') || 'video', { direction: 'sendrecv' });
      await offer();
    }
  }, [closePeer, isInterviewer, offer, signal]);

  const handleSignal = useCallback(async ({ fromCallId, toCallId, data }) => {
    if (!callRef.current || toCallId !== callRef.current.callId) return;
    if (!callRef.current.iceServers) return;
    if (data.renew) {
      if (isInterviewer) await openPeer(fromCallId);
      return;
    }
    if (peerRef.current?.session !== data.session) {
      if (isInterviewer || data.description?.type !== 'offer') return;
      await openPeer(fromCallId, data.session);
    }
    const peer = peerRef.current;
    if (data.description) {
      await peer.pc.setRemoteDescription(data.description);
      if (data.description.type === 'offer') {
        await Promise.all(peer.pc.getTransceivers().map((transceiver) => {
          transceiver.direction = 'sendrecv';
          return transceiver.sender.replaceTrack(localTrack(transceiver.receiver.track.kind));
        }));
        await peer.pc.setLocalDescription(await peer.pc.createAnswer());
        signal({ description: peer.pc.localDescription });
      }
      const waiting = peer.candidates.splice(0);
      await Promise.all(waiting.map((candidate) => peer.pc.addIceCandidate(candidate).catch(() => {})));
      return;
    }
    if (data.candidate) {
      if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
      else peer.candidates.push(data.candidate);
    }
  }, [isInterviewer, openPeer, signal]);

  // Who is in the call changed: connect to the other person, or let go.
  const handleState = useCallback(async (state) => {
    const list = state?.participants || [];
    setParticipants(list);
    if (!callRef.current?.iceServers) return; // not in the call (yet)
    const other = list.find((person) => person.role !== myRole);
    clearTimeout(waitRef.current);
    if (!other) {
      const peer = peerRef.current;
      const drop = () => {
        if (peerRef.current === peer) {
          closePeer();
          setLink('waiting');
        }
      };
      if (peer?.pc.connectionState === 'connected' && state.left !== peer.callId) waitRef.current = setTimeout(drop, KEEP_PEER_MS);
      else drop();
      return;
    }
    if (peerRef.current?.callId !== other.callId) {
      if (isInterviewer) await openPeer(other.callId);
      else {
        // The interviewer's offer opens the connection; ask if none comes.
        closePeer();
        setLink('connecting');
        waitRef.current = setTimeout(() => {
          if (callRef.current && !peerRef.current) askToRenew(other.callId);
        }, RENEW_AFTER_MS);
      }
    }
  }, [askToRenew, closePeer, isInterviewer, myRole, openPeer]);

  const enqueue = useCallback((task) => {
    queueRef.current = queueRef.current.then(task).catch((error) => {
      console.error('Interview call', error);
      if (callRef.current) setLink('failed');
    });
    return queueRef.current;
  }, []);

  const announce = useCallback(() => new Promise((resolve, reject) => {
    const socket = socketNowRef.current;
    if (!socket) {
      reject(new Error('Not connected to the room yet.'));
      return;
    }
    socket.timeout(10000).emit('call-join', {
      roomId,
      callId: callRef.current.callId,
      media: mediaRef.current,
    }, (error, reply) => {
      if (error || !reply?.ok) reject(new Error(reply?.message || 'The room did not answer. Try again.'));
      else resolve(reply);
    });
  }), [roomId]);

  const join = useCallback(async ({ video }) => {
    if (joiningRef.current || callRef.current) return;
    if (!canCall()) {
      toast.error('This browser can’t make calls. Use a current Chrome, Edge, Firefox or Safari.');
      return;
    }
    joiningRef.current = true;
    setPhase('joining');
    let stream = null;
    try {
      stream = await openMedia(video);
    } catch (error) {
      toast.error(mediaErrorMessage(error));
      joiningRef.current = false;
      setPhase('idle');
      return;
    }
    if (closedRef.current) {
      stopStream(stream);
      return;
    }
    try {
      callRef.current = { callId: uuidV4(), stream, iceServers: null };
      mediaRef.current = { audio: true, video: stream.getVideoTracks().length > 0 };
      setMedia(mediaRef.current);
      const reply = await announce();
      // The page was closed while the room answered.
      if (!callRef.current) return;
      callRef.current.iceServers = reply.iceServers;
      setLocalStream(stream);
      setPhase('joined');
      setLink('waiting');
      enqueue(() => handleState(reply));
    } catch (error) {
      stopStream(stream);
      hangUp({ tell: false });
      toast.error(error.message);
    } finally {
      joiningRef.current = false;
    }
  }, [announce, enqueue, handleState, hangUp]);

  const toggleMic = useCallback(() => {
    const track = localTrack('audio');
    if (!track) return;
    track.enabled = !track.enabled;
    changeMedia({ ...mediaRef.current, audio: track.enabled });
  }, [changeMedia]);

  // Off stops the camera itself, so its light goes out.
  const switchingCameraRef = useRef(false);
  const toggleCamera = useCallback(async () => {
    const call = callRef.current;
    if (!call || switchingCameraRef.current) return;
    switchingCameraRef.current = true;
    const sender = () => peerRef.current?.pc.getTransceivers()
      .find((transceiver) => transceiver.receiver.track.kind === 'video')?.sender;
    try {
      const current = localTrack('video');
      if (current) {
        await sender()?.replaceTrack(null);
        current.stop();
        call.stream.removeTrack(current);
      } else {
        const extra = await navigator.mediaDevices.getUserMedia({ video: VIDEO });
        const track = extra.getVideoTracks()[0];
        if (callRef.current !== call) {
          stopStream(extra);
          return;
        }
        call.stream.addTrack(track);
        await sender()?.replaceTrack(track);
      }
      setLocalStream(new MediaStream(call.stream.getTracks()));
      changeMedia({ ...mediaRef.current, video: !current });
    } catch (error) {
      toast.error(mediaErrorMessage(error, 'camera'));
    } finally {
      switchingCameraRef.current = false;
    }
  }, [changeMedia]);

  const retry = useCallback(() => {
    if (!peerRef.current) return;
    const { callId } = peerRef.current;
    setLink('reconnecting');
    if (isInterviewer) enqueue(() => openPeer(callId));
    else askToRenew(callId);
  }, [askToRenew, enqueue, isInterviewer, openPeer]);

  // The latest handlers, so the socket listeners below never need re-attaching.
  const handlersRef = useRef({});
  handlersRef.current = { handleSignal, handleState, hangUp, announce };

  // The room's socket appears after the page joins; attach when it does.
  useEffect(() => {
    closedRef.current = false;
    let attached = null;
    let known = false;
    const onState = (state) => {
      if (state?.roomId !== roomId) return;
      known = true;
      enqueue(() => handlersRef.current.handleState(state));
    };
    const onSignal = (payload) => {
      if (payload?.roomId === roomId) enqueue(() => handlersRef.current.handleSignal(payload));
    };
    const onReplaced = (payload) => {
      if (payload?.roomId !== roomId || payload.callId !== callRef.current?.callId) return;
      handlersRef.current.hangUp({ tell: false });
      toast('You joined the call from another tab.', { icon: '📞' });
    };
    // Back after a network drop: take the same seat again. Joining the room
    // happens on the same event, so this asks until the room lets it in.
    const onConnect = () => {
      known = false;
      if (!callRef.current) return;
      const { callId } = callRef.current;
      const rejoin = async (left) => {
        if (callRef.current?.callId !== callId) return;
        try {
          const reply = await handlersRef.current.announce();
          enqueue(() => handlersRef.current.handleState(reply));
        } catch {
          if (left > 0) setTimeout(() => rejoin(left - 1), 1000);
          else if (callRef.current?.callId === callId) handlersRef.current.hangUp({ tell: false });
        }
      };
      rejoin(10);
    };
    const detach = () => {
      attached?.off('call-state', onState);
      attached?.off('call-signal', onSignal);
      attached?.off('call-replaced', onReplaced);
      attached?.off('connect', onConnect);
    };
    const attach = () => {
      const socket = socketRef?.current || null;
      if (socket !== attached) {
        detach();
        attached = socket;
        socketNowRef.current = socket;
        known = false;
        socket?.on('call-state', onState);
        socket?.on('call-signal', onSignal);
        socket?.on('call-replaced', onReplaced);
        socket?.on('connect', onConnect);
      }
      // Someone may already be in the call; ask until we are in the room.
      if (attached?.connected && !known) {
        attached.emit('call-state-request', { roomId }, (reply) => { if (reply?.ok) onState(reply); });
      }
    };
    attach();
    const timer = setInterval(attach, ATTACH_EVERY_MS);
    const onPageHide = () => handlersRef.current.hangUp();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      closedRef.current = true;
      clearInterval(timer);
      window.removeEventListener('pagehide', onPageHide);
      handlersRef.current.hangUp();
      detach();
    };
  }, [enqueue, roomId, socketRef]);

  return {
    phase,
    link,
    media,
    localStream,
    remoteStream,
    other: participants.find((person) => person.role !== myRole) || null,
    otherLabel: isInterviewer ? 'candidate' : 'interviewer',
    join,
    leave: hangUp,
    toggleMic,
    toggleCamera,
    retry,
  };
};

export default useInterviewCall;
