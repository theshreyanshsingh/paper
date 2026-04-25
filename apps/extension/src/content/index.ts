import { mountGoogleMeet, matchGoogleMeetUrl } from '../adapters/google-meet';
import { matchTeamsUrl, mountTeams } from '../adapters/teams-web';
import { matchZoomUrl, mountZoom } from '../adapters/zoom-web';

const url = window.location.href;
if (matchGoogleMeetUrl(url)) {
  void mountGoogleMeet();
} else if (matchZoomUrl(url)) {
  void mountZoom();
} else if (matchTeamsUrl(url)) {
  void mountTeams();
}
