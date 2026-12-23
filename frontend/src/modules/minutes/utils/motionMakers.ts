import type { AttendeeEntry } from '../types/minutes';

/** Someone on the roll who was there and may move, second and vote. */
export interface RollVoter {
  /** Tells apart two members of the same name. */
  id: string;
  name: string;
  user_id: string | null;
  /** The name as listed: with the role when two people here share it. */
  label: string;
}

/** Everyone on the roll who can vote, in the order the roll lists them. */
export const rollVoters = (attendees: AttendeeEntry[]): RollVoter[] => {
  const voters: (RollVoter & { role: string })[] = [];
  for (const a of attendees) {
    const here = a.status ? ['present', 'late', 'left_early'].includes(a.status) : a.present;
    const name = a.name.trim();
    const id = a.user_id ?? `name:${name}`;
    if (here && name && !voters.some((v) => v.id === id)) {
      voters.push({ id, name, user_id: a.user_id ?? null, label: name, role: a.role?.trim() ?? '' });
    }
  }
  return voters.map(({ role, ...voter }) => ({
    ...voter,
    label:
      role && voters.some((v) => v.id !== voter.id && v.name === voter.name) ? `${voter.name} (${role})` : voter.name,
  }));
};

/** Members on the roll who can make a motion, each name once. */
export const motionMakers = (attendees: AttendeeEntry[]): string[] => [
  ...new Set(rollVoters(attendees).map((v) => v.name)),
];
