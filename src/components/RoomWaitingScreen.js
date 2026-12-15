import React from 'react';
import { WaitingArt } from './Illustrations';

// Shown while a room connects, or while a guest waits for the leader to admit them.
const RoomWaitingScreen = ({ isWaitingForHost, username, roomId, roomLabel = 'room', onCancel }) => (
  <div className="roomWaitingScreen">
    <div className="roomWaitingCard" role="status" aria-live="polite">
      <WaitingArt className="roomWaitingArt" waiting={isWaitingForHost} />
      <h1>{isWaitingForHost ? 'Waiting for the room leader' : `Opening ${roomLabel}`}</h1>
      <p>
        {isWaitingForHost
          ? `${username}, your request to join has been sent. You'll enter as soon as the leader admits you.`
          : 'Connecting you to your collaborators.'}
      </p>
      <code className="roomWaitingId">{roomId}</code>
      <button type="button" className="btn-outline roomWaitingCancel" onClick={onCancel}>
        Cancel and go back
      </button>
    </div>
  </div>
);

export default RoomWaitingScreen;
