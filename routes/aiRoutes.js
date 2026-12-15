const express = require('express');
const { streamRoomAIChat } = require('../controllers/aiController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();

router.post('/chat', protect, (req, res, next) => {
  streamRoomAIChat(req, res).catch((error) => {
    console.error('[ai:route-error]', error.message);

    if (res.headersSent) {
      next(error);
      return;
    }

    res.status(500).json({
      message: 'Unable to start the AI assistant right now.',
    });
  });
});

module.exports = router;
