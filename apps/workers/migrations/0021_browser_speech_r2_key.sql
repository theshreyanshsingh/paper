-- Optional full R2 object key for large Web Speech JSON (`browser-speech-raw.json` under `r2_prefix`).

ALTER TABLE recordings ADD COLUMN browser_speech_r2_key TEXT;
