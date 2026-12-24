import React, { useEffect, useRef } from 'react';
import { Mic, MicOff, PhoneOff, VideoOff, VideoOn } from '../icons';
import './InterviewPanel.css';

const Player = ({ stream, muted = false, hidden = false, className, label }) => {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);
  // Hidden, not removed: this element also plays the other person's voice.
  return <video ref={ref} autoPlay playsInline muted={muted} className={`${className} ${hidden ? 'is-hidden' : ''}`} aria-label={label} />;
};

const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';

const linkText = ({ link, otherLabel }) => ({
  waiting: `Waiting for the ${otherLabel} to join the call…`,
  connecting: 'Connecting…',
  reconnecting: 'Connection lost. Reconnecting…',
  failed: 'The call could not connect on this network.',
}[link]);

// The call card in the interview panel. `floating` is the small version shown
// over the editor while the panel is hidden.
const InterviewCall = ({ call, floating = false }) => {
  const { phase, link, media, other, otherLabel } = call;

  if (phase !== 'joined') {
    if (floating && !other) return null;
    return (
      <section className={`interviewCall is-idle ${floating ? 'is-floating' : ''}`} aria-label="Call">
        <p className="interviewCallInvite" role="status">
          {other ? <><span className="interviewCallDot" /> {other.username} is in the call</> : `Talk to the ${otherLabel} face to face`}
        </p>
        <div className="interviewCallJoin">
          <button type="button" className="btn-primary" disabled={phase === 'joining'} onClick={() => call.join({ video: true })}>
            <VideoOn size={14} /> {phase === 'joining' ? 'Joining…' : 'Join with video'}
          </button>
          <button type="button" className="btn-outline" disabled={phase === 'joining'} onClick={() => call.join({ video: false })}>
            <Mic size={14} /> Voice only
          </button>
        </div>
      </section>
    );
  }

  const isConnected = link === 'connected';
  const showsVideo = isConnected && Boolean(other?.media?.video);
  return (
    <section className={`interviewCall is-active ${floating ? 'is-floating' : ''}`} aria-label="Call">
      <div className="interviewCallStage">
        <Player stream={call.remoteStream} hidden={!showsVideo} className="interviewCallRemote" label={`Video of the ${otherLabel}`} />
        {!showsVideo ? (
          <div className="interviewCallPlaceholder">
            {other ? <span className="interviewCallAvatar">{initials(other.username)}</span> : null}
            <p role="status">{isConnected ? 'Camera is off' : linkText(call)}</p>
            {link === 'failed' ? (
              <button type="button" className="btn-outline" onClick={call.retry}>Try again</button>
            ) : null}
          </div>
        ) : null}
        {other ? (
          <span className="interviewCallName">
            {other.media?.audio ? null : <MicOff size={12} aria-label="Muted" />}
            {other.username}
          </span>
        ) : null}
        {media.video ? (
          <Player stream={call.localStream} muted className="interviewCallSelf" label="Your video" />
        ) : null}
      </div>
      <div className="interviewCallControls">
        <button
          type="button"
          className={media.audio ? '' : 'is-off'}
          onClick={call.toggleMic}
          aria-pressed={!media.audio}
          title={media.audio ? 'Mute your microphone' : 'Unmute your microphone'}
          aria-label={media.audio ? 'Mute your microphone' : 'Unmute your microphone'}
        >
          {media.audio ? <Mic size={16} /> : <MicOff size={16} />}
        </button>
        <button
          type="button"
          className={media.video ? '' : 'is-off'}
          onClick={call.toggleCamera}
          aria-pressed={!media.video}
          title={media.video ? 'Turn your camera off' : 'Turn your camera on'}
          aria-label={media.video ? 'Turn your camera off' : 'Turn your camera on'}
        >
          {media.video ? <VideoOn size={16} /> : <VideoOff size={16} />}
        </button>
        <button type="button" className="is-leave" onClick={() => call.leave()} title="Leave the call" aria-label="Leave the call">
          <PhoneOff size={16} />
        </button>
      </div>
    </section>
  );
};

export default InterviewCall;
