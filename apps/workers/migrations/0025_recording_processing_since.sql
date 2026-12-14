-- When the recording last entered `processing` (finalize, late-part requeue, Regenerate, reconciler
-- auto-finalize). The reconciler's 7-day "never transcribed" clock runs from here instead of the
-- capture time, so a Regenerate of an old meeting during a jobs outage is not failed immediately.
-- NULL on legacy rows: the reconciler falls back to the capture time (previous behaviour).
ALTER TABLE recordings ADD COLUMN processing_since INTEGER;
