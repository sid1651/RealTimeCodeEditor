import { io } from "socket.io-client";
import { getStoredToken } from "./utils/auth";

export const resolveBackendUrl = () => {
  const envBackend = process.env.REACT_APP_BACKEND?.trim();
  if (envBackend) {
    return envBackend.replace(/\/+$/, "");
  }

  if (typeof window !== "undefined") {
    const { protocol, hostname, port } = window.location;

    if (port === "3000") {
      return `${protocol}//${hostname}:5001`;
    }

    return `${protocol}//${hostname}${port ? `:${port}` : ""}`;
  }

  return "http://localhost:5001";
};

export const getBackendCandidates = () => {
  const candidates = [];
  const envBackend = process.env.REACT_APP_BACKEND?.trim();

  if (envBackend) {
    candidates.push(envBackend);
  }

  if (typeof window !== "undefined") {
    const { protocol, hostname, port, origin } = window.location;
    candidates.push(origin);

    if (port !== "5001") {
      candidates.push(`${protocol}//${hostname}:5001`);
    }

    candidates.push("http://localhost:5001");
    candidates.push("http://127.0.0.1:5001");
  } else {
    candidates.push("http://localhost:5001");
    candidates.push("http://127.0.0.1:5001");
  }

  return [...new Set(candidates.map((candidate) => candidate.replace(/\/+$/, "")))];
};

// WebSocket first (faster, one long-lived connection); if a network blocks
// it, fall back to HTTP long-polling. Reconnects keep trying with a growing
// delay, so a weak connection is not hammered.
const baseOptions = {
  // Proves who is signed in. A function, so every reconnect sends the
  // current sign-in.
  auth: (send) => send({ token: getStoredToken() }),
  transports: ["websocket", "polling"],
  tryAllTransports: true,
  forceNew: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 8000,
  randomizationFactor: 0.5,
  timeout: 10000,
};

export const backend = resolveBackendUrl();

// In development, window.__kodikosSockets lists the open sockets so a
// dropped connection can be simulated from the browser console.
const track = (socket) => {
  if (process.env.NODE_ENV === 'development' && typeof window !== 'undefined') {
    window.__kodikosSockets = (window.__kodikosSockets || []).filter((s) => s.active);
    window.__kodikosSockets.push(socket);
  }
  return socket;
};

export const initSocketJS = async () => track(io(`${backend}/js`, baseOptions));
export const initSocketHTML = async () => track(io(`${backend}/html`, baseOptions));
export const initSocketCSS = async () => track(io(`${backend}/css`, baseOptions));
