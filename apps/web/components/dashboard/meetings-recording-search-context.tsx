'use client';

import { createContext, useContext, useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';

export type MeetingsRecordingSearchContextValue = {
  workspaceId: string;
  recordingSearchInput: string;
  setRecordingSearchInput: Dispatch<SetStateAction<string>>;
  recordingSearchOpenedByUser: boolean;
  setRecordingSearchOpenedByUser: Dispatch<SetStateAction<boolean>>;
  debouncedRecordingSearch: string;
  filtersAnchorEl: HTMLElement | null;
  setFiltersAnchorEl: Dispatch<SetStateAction<HTMLElement | null>>;
};

const MeetingsRecordingSearchContext = createContext<MeetingsRecordingSearchContextValue | null>(null);

export function MeetingsRecordingSearchProvider({
  workspaceId,
  children,
}: {
  workspaceId: string;
  children: ReactNode;
}) {
  const [recordingSearchInput, setRecordingSearchInput] = useState('');
  const [recordingSearchOpenedByUser, setRecordingSearchOpenedByUser] = useState(false);
  const [debouncedRecordingSearch, setDebouncedRecordingSearch] = useState('');
  const [filtersAnchorEl, setFiltersAnchorEl] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedRecordingSearch(recordingSearchInput.trim()), 350);
    return () => window.clearTimeout(t);
  }, [recordingSearchInput]);

  useEffect(() => {
    setRecordingSearchInput('');
    setRecordingSearchOpenedByUser(false);
    setDebouncedRecordingSearch('');
    setFiltersAnchorEl(null);
  }, [workspaceId]);

  const value = useMemo(
    () => ({
      workspaceId,
      recordingSearchInput,
      setRecordingSearchInput,
      recordingSearchOpenedByUser,
      setRecordingSearchOpenedByUser,
      debouncedRecordingSearch,
      filtersAnchorEl,
      setFiltersAnchorEl,
    }),
    [
      workspaceId,
      recordingSearchInput,
      recordingSearchOpenedByUser,
      debouncedRecordingSearch,
      filtersAnchorEl,
    ]
  );

  return (
    <MeetingsRecordingSearchContext.Provider value={value}>{children}</MeetingsRecordingSearchContext.Provider>
  );
}

export function useMeetingsRecordingSearch(): MeetingsRecordingSearchContextValue {
  const v = useContext(MeetingsRecordingSearchContext);
  if (!v) {
    throw new Error('useMeetingsRecordingSearch must be used within MeetingsRecordingSearchProvider');
  }
  return v;
}

export function useOptionalMeetingsRecordingSearch(): MeetingsRecordingSearchContextValue | null {
  return useContext(MeetingsRecordingSearchContext);
}
