// Public, read-only registry for `npx kodikos add <code>`.
//   GET /api/registry/components/:name/:author   e.g. /dashboard/siddhu
//   GET /api/registry/components/:roomId
// Only components listed in Community are served.
const express = require('express');
const { buildComponentPackage, isRoomIdLike, parseComponentCode } = require('../utils/componentRegistry');

const createRegistryRouter = ({ Room, ensureComponentCode, siteUrl = '' } = {}) => {
  const router = express.Router();

  const findListed = (filter) => Room.findOne({ ...filter, 'community.component.isListed': true })
    .populate('owner', 'name');

  const send = async (res, room) => {
    if (!room || !room.community?.component?.isListed) {
      return res.status(404).json({ message: 'No published Kodikos component has that code.' });
    }
    if (ensureComponentCode && !room.community.component.code) {
      if (await ensureComponentCode(room)) {
        await Room.updateOne(
          { _id: room._id, 'community.component.code': { $exists: false } },
          { $set: { 'community.component.code': room.community.component.code } }
        );
      }
    }
    res.set('Cache-Control', 'public, max-age=30');
    return res.status(200).json({ component: buildComponentPackage(room, { siteUrl }) });
  };

  router.get('/components/:name/:author', async (req, res) => {
    const code = parseComponentCode(`${req.params.name}/${req.params.author}`);
    if (!code) {
      return res.status(400).json({ message: 'A component code looks like name/author, e.g. dashboard/siddhu.' });
    }
    try {
      return await send(res, await findListed({ 'community.component.code': code }));
    } catch (error) {
      return res.status(500).json({ message: 'Unable to load the component.' });
    }
  });

  router.get('/components/:id', async (req, res) => {
    const { id } = req.params;
    if (!isRoomIdLike(id)) {
      return res.status(400).json({ message: 'A component code looks like name/author, e.g. dashboard/siddhu.' });
    }
    try {
      return await send(res, await findListed({ roomId: id }));
    } catch (error) {
      return res.status(500).json({ message: 'Unable to load the component.' });
    }
  });

  return router;
};

module.exports = { createRegistryRouter };
