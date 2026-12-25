/**
 * Slice routes: synchronous endpoints and async jobs share one upload chain.
 */

const express = require('express');
const { sliceRateLimiter, jobPollRateLimiter } = require('../middleware/rateLimit');
const { sliceQueuePrecheck } = require('../middleware/queuePrecheck');
const { uploadModelFile } = require('../middleware/upload');
const { handleSlicePrusa, handleSliceOrca } = require('../services/slice.service');
const {
    submitPrusaSliceJob,
    submitOrcaSliceJob,
    getSliceJobStatus
} = require('../services/jobs/slice-jobs.service');

const router = express.Router();
const acceptUpload = [sliceRateLimiter, sliceQueuePrecheck, uploadModelFile];

router.post('/prusa/slice', acceptUpload, handleSlicePrusa);
router.post('/orca/slice', acceptUpload, handleSliceOrca);
router.post('/prusa/slice/jobs', acceptUpload, submitPrusaSliceJob);
router.post('/orca/slice/jobs', acceptUpload, submitOrcaSliceJob);
router.get('/slice/jobs/:jobId', jobPollRateLimiter, getSliceJobStatus);

module.exports = router;
