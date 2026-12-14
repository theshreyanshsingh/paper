import { describe, expect, test } from 'bun:test';
import { meetingCallKey } from '../src/lib/injectable-tab';

describe('meetingCallKey', () => {
  test('Google Meet: a call, not the home page', () => {
    expect(meetingCallKey('https://meet.google.com/abc-defg-hij')).toBe('meet:abc-defg-hij');
    expect(meetingCallKey('https://meet.google.com/abc-defg-hij?authuser=1&pli=1')).toBe('meet:abc-defg-hij');
    expect(meetingCallKey('https://meet.google.com/')).toBeNull();
    expect(meetingCallKey('https://meet.google.com/landing')).toBeNull();
  });

  test('Zoom: the web client, not the launcher page', () => {
    expect(meetingCallKey('https://app.zoom.us/wc/81234567890/join?fromPWA=1')).toBe('zoom:81234567890');
    expect(meetingCallKey('https://us02web.zoom.us/wc/join/81234567890')).toBe('zoom:81234567890');
    expect(meetingCallKey('https://us02web.zoom.us/j/81234567890?pwd=x')).toBeNull();
    expect(meetingCallKey('https://zoom.us/')).toBeNull();
  });

  test('Teams: a meeting link, not the chat app', () => {
    expect(
      meetingCallKey('https://teams.microsoft.com/v2/?meetingjoin=true#/l/meetup-join/19:meeting_abc@thread.v2/0?context=x')
    ).toBe('teams:meetup-join/19:meeting_abc@thread.v2/0');
    expect(meetingCallKey('https://teams.live.com/meet/9381234567890?p=abc')).toBe('teams:/meet/9381234567890');
    expect(meetingCallKey('https://teams.microsoft.com/v2/')).toBeNull();
  });

  test('other sites are never calls', () => {
    expect(meetingCallKey('https://example.com/meet/123')).toBeNull();
    expect(meetingCallKey('https://meet.google.com.evil.example/abc-defg-hij')).toBeNull();
    expect(meetingCallKey(undefined)).toBeNull();
    expect(meetingCallKey('not a url')).toBeNull();
  });
});
