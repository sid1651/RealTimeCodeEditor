// Loaded before server.js (node -r) so the real server runs with a few rooms
// and people in memory instead of MongoDB. See test/liveConnections.test.js.
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const replace = (file, exports) => {
  const id = require.resolve(path.join(root, file));
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
const patch = (file, methods) => Object.assign(require(path.join(root, file)), methods);

const { rooms, users } = JSON.parse(process.env.TEST_DATA);

// Answers like a Mongoose query: chainable, and a promise.
const query = (value) => {
  const promise = Promise.resolve(value);
  const chain = { select: () => chain, lean: () => chain, then: promise.then.bind(promise), catch: promise.catch.bind(promise) };
  return chain;
};

replace('config/db.js', async () => {});
patch('models/User.js', { findById: (id) => query(users.find((user) => user._id === id) || null) });
patch('models/Room.js', {
  findOne: (filter) => query(rooms.find((room) => room.roomId === filter.roomId
    && (!filter['admittedUsers.userId'] || (room.admittedUsers || []).includes(filter['admittedUsers.userId']))) || null),
  findOneAndUpdate: () => query(null),
  updateOne: (filter, change) => {
    const room = rooms.find((item) => item.roomId === filter.roomId);
    const added = change.$push?.admittedUsers?.$each[0].userId;
    if (room && added) room.admittedUsers = [...(room.admittedUsers || []), added];
    return query(null);
  },
});
patch('models/Notification.js', { create: async () => ({}) });
