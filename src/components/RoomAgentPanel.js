import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Check, Loader2, Plugs, Send, Sparkles, StopCircle, Terminal, X } from '../icons';
import { cancelRoomTask, getRoomAgents, startRoomTask } from '../utils/agentsApi';
import MessageResponse from './ai-elements/MessageResponse';
import RoomConnectorsTab from './RoomConnectorsTab';

const TOOL = {
  claude: { label: 'Claude Code', Icon: Sparkles, hue: 'orange' },
  codex: { label: 'Codex', Icon: Terminal, hue: 'blue' },
};
const ACTIVE = new Set(['queued', 'running']);
const STEP_LABEL = {
  list_rooms: 'Looked up rooms',
  get_room: 'Opened the file tree',
  read_files: 'Read',
  search_files: 'Searched for',
  write_file: 'Wrote',
  edit_file: 'Edited',
  rename_path: 'Renamed',
  delete_path: 'Deleted',
  get_preview_logs: 'Checked the live preview',
  run_code: 'Ran the program',
  save_checkpoint: 'Saved checkpoint',
  list_checkpoints: 'Looked at checkpoints',
  restore_checkpoint: 'Restored checkpoint',
  create_room: 'Created a room',
};

const statusText = (task) => ({
  queued: 'Waiting',
  running: 'Working…',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Stopped',
}[task.status] || task.status);

// One agent run: the request, the live steps, and the agent's reply.
const TaskCard = ({ task, onStop }) => {
  const tool = TOOL[task.tool] || TOOL.claude;
  const steps = task.events.filter((event) => event.type === 'tool');
  const messages = task.events.filter((event) => event.type === 'text');
  const lastMessage = task.summary || messages[messages.length - 1]?.text || '';
  const [showSteps, setShowSteps] = useState(true);

  return (
    <article className={`agentTask ${task.status}`}>
      <div className="agentTaskAsk">
        <span className="agentTaskWho">{task.requestedBy}</span>
        <p>{task.prompt}</p>
      </div>

      <div className="agentTaskRun">
        <header className="agentTaskHead">
          <span className={`agentsLogo small hue-${tool.hue}`}><tool.Icon size={14} /></span>
          <span className="agentTaskName">
            {tool.label}
            <span className="connectMuted"> · {task.ownerName}’s {task.hostname}</span>
          </span>
          <span className={`agentTaskStatus ${task.status}`}>
            {task.status === 'running' ? <Loader2 size={12} className="spin" /> : null}
            {task.status === 'done' ? <Check size={12} /> : null}
            {statusText(task)}
          </span>
          {ACTIVE.has(task.status) ? (
            <button type="button" className="agentsLink" onClick={() => onStop(task)} title="Stop this task">
              <StopCircle size={14} /> Stop
            </button>
          ) : null}
        </header>

        {steps.length ? (
          <div className="agentSteps">
            <button type="button" className="agentStepsToggle" onClick={() => setShowSteps((value) => !value)}>
              {steps.length} step{steps.length === 1 ? '' : 's'} {showSteps ? '▾' : '▸'}
            </button>
            {showSteps ? (
              <ol>
                {steps.slice(-40).map((step, index) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <li key={index}>
                    <span>{STEP_LABEL[step.tool] || step.tool}</span>
                    {step.text ? <code>{step.text}</code> : null}
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
        ) : null}

        {lastMessage ? <div className="agentTaskReply"><MessageResponse>{lastMessage}</MessageResponse></div> : null}
        {task.status === 'queued' ? <p className="agentTaskHint">Waiting for {task.hostname}. It runs one task at a time.</p> : null}
        {task.error ? <p className="agentTaskError">{task.error}</p> : null}
      </div>
    </article>
  );
};

// Topbar button + side panel where anyone in the room hands tasks to Claude Code
// or Codex running on a member's computer. Progress is broadcast to the whole
// room over the /js socket ('agent-task'), and the agent's edits sync live.
const RoomAgentPanel = ({ roomId, socketRef, username }) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('agent');
  const [agents, setAgents] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [choice, setChoice] = useState('');
  const pickedRef = useRef(false); // true once the person chooses an agent themselves
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const feedRef = useRef(null);

  // Your own computers come first, so a task goes to your agent unless you pick another.
  const options = useMemo(() => [...agents].sort((a, b) => Number(Boolean(b.mine)) - Number(Boolean(a.mine))).flatMap((agent) => (
    ['claude', 'codex']
      .filter((tool) => agent.enabled?.[tool] && agent.tools?.[tool]?.installed && agent.tools?.[tool]?.loggedIn)
      .map((tool) => ({
        value: `${agent.agentId}:${tool}`,
        agentId: agent.agentId,
        tool,
        label: `${TOOL[tool].label} · ${agent.mine ? 'your' : `${agent.ownerName}’s`} ${agent.hostname}${agent.busy ? ' (busy)' : ''}`,
      }))
  )), [agents]);

  const load = useCallback(async () => {
    try {
      const data = await getRoomAgents(roomId);
      setAgents(data.agents || []);
      setTasks((current) => {
        const byId = new Map(current.map((task) => [task.taskId, task]));
        (data.tasks || []).forEach((task) => byId.set(task.taskId, task));
        return [...byId.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      });
    } catch {
      // Signed-out guests and rooms without access simply see no agents.
    }
  }, [roomId]);

  useEffect(() => {
    load();
    const timer = setInterval(load, open ? 6000 : 20000);
    return () => clearInterval(timer);
  }, [load, open]);

  useEffect(() => {
    if (!options.length) return;
    const stillListed = options.some((option) => option.value === choice);
    // Until the person picks one, follow the top of the list (their own agent once it shows up).
    if (!stillListed || (!pickedRef.current && choice !== options[0].value)) setChoice(options[0].value);
  }, [choice, options]);

  // Live task updates from the room socket (attach once the socket exists).
  useEffect(() => {
    let socket = null;
    const onTask = (task) => {
      setTasks((current) => {
        const exists = current.some((item) => item.taskId === task.taskId);
        const next = exists ? current.map((item) => (item.taskId === task.taskId ? task : item)) : [...current, task];
        return next.slice(-30);
      });
    };
    const attach = () => {
      if (socket || !socketRef?.current) return;
      socket = socketRef.current;
      socket.on('agent-task', onTask);
    };
    attach();
    const timer = setInterval(attach, 1000);
    return () => {
      clearInterval(timer);
      if (socket) socket.off('agent-task', onTask);
    };
  }, [socketRef]);

  useEffect(() => {
    if (open && feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [open, tasks]);

  const running = tasks.filter((task) => ACTIVE.has(task.status));

  const send = async (event) => {
    event?.preventDefault();
    const option = options.find((item) => item.value === choice);
    if (!option || !prompt.trim()) return;
    setSending(true);
    try {
      const { task } = await startRoomTask(roomId, {
        agentId: option.agentId,
        tool: option.tool,
        prompt: prompt.trim(),
        username,
        roomPath: window.location.pathname,
      });
      setTasks((current) => (current.some((item) => item.taskId === task.taskId) ? current : [...current, task]));
      setPrompt('');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to send the task.');
      load();
    } finally {
      setSending(false);
    }
  };

  const stop = async (task) => {
    try {
      await cancelRoomTask(roomId, task.taskId);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to stop the task.');
    }
  };

  const panel = open ? (
    <aside className="agentPanel" aria-label="Room agent">
      <header className="agentPanelHead">
        <div>
          <div className="segmented agentPanelTabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'agent'} className={tab === 'agent' ? 'active' : ''} onClick={() => setTab('agent')}>
              <Sparkles size={14} /> Agent
            </button>
            <button type="button" role="tab" aria-selected={tab === 'apps'} className={tab === 'apps' ? 'active' : ''} onClick={() => setTab('apps')}>
              <Plugs size={14} /> Connectors
            </button>
          </div>
          <span className="connectMuted">
            {tab === 'agent'
              ? 'Claude Code and Codex from people’s computers. Everyone here sees the work live.'
              : 'Your connected apps. Ask Kódikos AI to use them for this room.'}
          </span>
        </div>
        <button type="button" className="iconBtn" onClick={() => setOpen(false)} aria-label="Close agent panel"><X size={16} /></button>
      </header>

      {tab === 'apps' ? <RoomConnectorsTab roomId={roomId} /> : (
      <>
      <div className="agentFeed" ref={feedRef}>
        {tasks.length ? tasks.map((task) => <TaskCard key={task.taskId} task={task} onStop={stop} />) : (
          <div className="agentEmpty">
            <Sparkles size={22} />
            <strong>Ask an agent to build something</strong>
            <span>“Add a dark-mode toggle”, “Fix the error in the preview”, “Write tests for main.py”. It edits this room while you all keep coding.</span>
          </div>
        )}
      </div>

      {options.length ? (
        <form className="agentComposer" onSubmit={send}>
          <select value={choice} onChange={(event) => { pickedRef.current = true; setChoice(event.target.value); }} aria-label="Agent">
            {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <div className="agentComposerBox">
            <textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) send(event);
              }}
              placeholder="What should the agent do in this room?"
              rows={3}
            />
            <button type="submit" className="btn-primary agentSend" disabled={sending || !prompt.trim()} aria-label="Send task">
              {sending ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
            </button>
          </div>
          <span className="agentComposerHint">⌘ Enter to send · runs on the owner’s own Claude / ChatGPT sign-in</span>
        </form>
      ) : (
        <div className="agentComposer agentNone">
          <strong>No agent is online for this room</strong>
          <span>
            Someone in the room needs Claude Code or Codex running through the Kódikos helper.{' '}
            <Link to="/connect">Set it up on your computer →</Link>
          </span>
        </div>
      )}
      </>
      )}
    </aside>
  ) : null;

  return (
    <>
      <button
        type="button"
        className={`btn-outline editorTopbarBtn agentTopbarBtn${running.length ? ' working' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title="Hand a task to Claude Code or Codex"
      >
        {running.length ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
        <span className="editorTopbarLabel">{running.length ? `${TOOL[running[0].tool]?.label || 'Agent'} working` : 'Agent'}</span>
      </button>
      {panel ? createPortal(panel, document.body) : null}
    </>
  );
};

export default RoomAgentPanel;
