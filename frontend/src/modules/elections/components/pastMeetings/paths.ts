export const PAST_MEETINGS_PATH = '/elections/past-meetings';

export const pastMeetingPath = (meetingId: string): string =>
  `${PAST_MEETINGS_PATH}?meeting=${encodeURIComponent(meetingId)}`;
