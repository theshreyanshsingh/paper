import { describe, expect, it } from 'vitest';
import { decideRecordingAttach, type RecordingAttachFacts } from './thread-recordings';

const crossWorkspace: RecordingAttachFacts = {
  sameWorkspace: false,
  viewerCanAccess: true,
  viewerIsMemberOfRecordingWorkspace: false,
  threadIsInViewerHomeWorkspace: true,
};

describe('decideRecordingAttach', () => {
  it('keeps the same-workspace rule: the viewer must be able to open the recording', () => {
    const same = { ...crossWorkspace, sameWorkspace: true };
    expect(decideRecordingAttach(same)).toEqual({ ok: true });
    expect(decideRecordingAttach({ ...same, viewerCanAccess: false })).toMatchObject({ ok: false, status: 403 });
  });

  it('allows a recording shared from a workspace the viewer is not in, in their own workspace', () => {
    expect(decideRecordingAttach(crossWorkspace)).toEqual({ ok: true });
  });

  it('answers like an unknown id when the viewer cannot open the other workspace recording', () => {
    expect(decideRecordingAttach({ ...crossWorkspace, viewerCanAccess: false })).toEqual({
      ok: false,
      status: 400,
      error: 'Recording not found',
    });
  });

  it('sends members of the recording workspace to a chat in that workspace', () => {
    expect(
      decideRecordingAttach({ ...crossWorkspace, viewerIsMemberOfRecordingWorkspace: true })
    ).toMatchObject({ ok: false, status: 403 });
  });

  it('refuses threads outside the viewer own workspace', () => {
    expect(
      decideRecordingAttach({ ...crossWorkspace, threadIsInViewerHomeWorkspace: false })
    ).toMatchObject({ ok: false, status: 403 });
  });
});
