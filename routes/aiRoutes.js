const express = require('express');
const { streamRoomAIChat } = require('../controllers/aiController');
const { protect } = require('../middleware/authMiddleware');
const { getRateLimiters } = require('../utils/rateLimit');

const router = express.Router();

// Limited per user (AI_REQUESTS_PER_MINUTE, default 12), after sign-in.
router.post('/chat', protect, getRateLimiters().ai, (req, res, next) => {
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
