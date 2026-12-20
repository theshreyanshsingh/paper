import { describe, expect, test } from 'bun:test';
import { isInjectableUrl, meetingCallKey, meetingSiteName } from '../src/lib/injectable-tab';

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

describe('meetingSiteName', () => {
  test('names the three meeting sites and nothing else', () => {
    expect(meetingSiteName('https://meet.google.com/abc-defg-hij')).toBe('Google Meet');
    expect(meetingSiteName('https://app.zoom.us/wc/123456789/join')).toBe('Zoom');
    expect(meetingSiteName('https://teams.microsoft.com/l/meetup-join/x')).toBe('Microsoft Teams');
    expect(meetingSiteName('https://teams.live.com/meet/123')).toBe('Microsoft Teams');
    expect(meetingSiteName('https://www.youtube.com/watch?v=x')).toBeNull();
    expect(meetingSiteName('chrome://newtab/')).toBeNull();
    expect(meetingSiteName(undefined)).toBeNull();
  });
});

describe('isInjectableUrl', () => {
  test('websites hold the panel; Chrome pages and the Web Store do not', () => {
    expect(isInjectableUrl('https://example.com/a')).toBe(true);
    expect(isInjectableUrl('http://localhost:3000/')).toBe(true);
    expect(isInjectableUrl('https://meet.google.com/abc-defg-hij')).toBe(true);
    expect(isInjectableUrl('chrome://newtab/')).toBe(false);
    expect(isInjectableUrl('chrome://extensions/')).toBe(false);
    expect(isInjectableUrl('chrome-extension://abc/page.html')).toBe(false);
    expect(isInjectableUrl('file:///Users/me/a.pdf')).toBe(false);
    expect(isInjectableUrl('about:blank')).toBe(false);
    expect(isInjectableUrl('https://chromewebstore.google.com/detail/x')).toBe(false);
    expect(isInjectableUrl('https://chrome.google.com/webstore/detail/x')).toBe(false);
    expect(isInjectableUrl('https://chrome.google.com/other')).toBe(true);
    expect(isInjectableUrl(undefined)).toBe(false);
  });
});
