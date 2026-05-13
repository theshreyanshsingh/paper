-- Raw Web Speech capture from the extension (JSON blob). User-facing transcript is LLM-regenerated in jobs.

ALTER TABLE recordings ADD COLUMN browser_speech_raw TEXT;
