// Accounts that have been let into a room. They can come back (a reload, a
// dropped connection, another device) without waiting for approval again.
// Kept by account, not by browser tab: a tab can change accounts.
const TTL_MS = 6 * 60 * 60 * 1000;
const KEEP_PER_ROOM = 100;

const createRoomAdmissions = ({ Room, ttlMs = TTL_MS, now = Date.now }) => {
  const rooms = new Map(); // roomId -> Map(userId -> last seen)

  const note = (roomId, userId) => {
    const people = rooms.get(roomId) || new Map();
    const known = people.has(userId);
    people.set(userId, now());
    rooms.set(roomId, people);
    return known;
  };

  const remember = (roomId, userId) => {
    if (!roomId || !userId || note(roomId, userId)) return;
    // Also saved with the room, so it survives a server restart (deploys,
    // Render waking up). The list is capped.
    Room.updateOne(
      { roomId, 'admittedUsers.userId': { $ne: userId } },
      { $push: { admittedUsers: { $each: [{ userId, at: new Date(now()) }], $slice: -KEEP_PER_ROOM } } },
    ).catch((error) => console.error(`Failed to save admitted user for ${roomId}:`, error.message));
  };

  const has = async (roomId, userId) => {
    if (!roomId || !userId) return false;
    const seenAt = rooms.get(roomId)?.get(userId);
    if (seenAt && now() - seenAt <= ttlMs) return true;
    try {
      const room = await Room.findOne({ roomId, 'admittedUsers.userId': userId }).select('_id').lean();
      if (!room) return false;
      note(roomId, userId);
      return true;
    } catch (error) {
      console.error(`Failed to check admitted user for ${roomId}:`, error.message);
      return false;
    }
  };

  const prune = () => {
    rooms.forEach((people, roomId) => {
      people.forEach((seenAt, userId) => {
        if (now() - seenAt > ttlMs) people.delete(userId);
      });
      if (people.size === 0) rooms.delete(roomId);
    });
  };

  return { remember, has, prune };
};

module.exports = { createRoomAdmissions };
