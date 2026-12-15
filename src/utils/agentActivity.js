import toast from 'react-hot-toast';

// Shows a short notice when an AI agent connected over MCP changes the room.
// The server emits 'agent-activity' on the /js namespace after each write.
const describe = ({ agent, action, paths = [] }) => {
  const name = agent || 'An AI agent';
  const target = paths.length === 1 ? paths[0] : `${paths.length} files`;
  return `${name} ${action || 'changed'} ${target}`;
};

export const listenForAgentActivity = (socket) => {
  if (!socket) return;
  socket.off('agent-activity');
  socket.on('agent-activity', (event) => {
    toast(describe(event || {}), { icon: '✦', id: `agent-${event?.paths?.join('|')}`, duration: 3000 });
  });
};
