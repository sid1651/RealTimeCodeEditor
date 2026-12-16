const express = require('express');
const Room = require('../models/Room');
const { executeCode } = require('../utils/executeCode');
const { getTemplateCode } = require('../controllers/roomController');
const { createInterviewController } = require('../controllers/interviewController');
const live = require('../utils/interviewLive');
const { protect } = require('../middleware/authMiddleware');

const controller = createInterviewController({ Room, executeCode, getTemplateCode, live });
const router = express.Router();

router.post('/', protect, controller.createInterview);
router.get('/:roomId', protect, controller.getInterview);
router.put('/:roomId', protect, controller.updateSetup);
router.post('/:roomId/start', protect, controller.startInterview);
router.post('/:roomId/end', protect, controller.endInterview);
router.put('/:roomId/notes', protect, controller.saveNotes);
router.post('/:roomId/run-tests', protect, controller.runInterviewTests);
router.get('/:roomId/replay', protect, controller.getReplay);
router.put('/:roomId/scorecard', protect, controller.saveScorecard);
router.post('/:roomId/fullscreen-exit', protect, controller.reportFullscreenExit);

module.exports = router;
