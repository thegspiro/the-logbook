/**
 * Department competency heat-map: members down the side, skills across the
 * top, each cell the member's current Dreyfus level.
 *
 * Every cell is a stored MemberCompetency row exactly as the member's own
 * competency view reports it — the same rows `/training/competency/members/
 * {id}` serves, fetched for the whole department in one request. Nothing here
 * grades or adjusts a level; an empty cell means no evaluation is on record.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { competencyService } from '../../services/trainingServices';
import useLoadData from '../../hooks/useLoadData';
import { ScrollCueRow } from '../ux/ScrollCueRow';
import { LoadFailedNotice } from './LoadFailedNotice';
import { useTimezone } from '../../hooks/useTimezone';
import { formatDate } from '../../utils/dateFormatting';
import type { CompetencyHeatmap as HeatmapData, MemberCompetency } from '../../types/training';

const COMPETENCY_LEVELS = [
  { level: 'novice', label: 'Novice', short: 'N', color: 'bg-slate-300 text-slate-900' },
  { level: 'advanced_beginner', label: 'Advanced Beginner', short: 'AB', color: 'bg-blue-300 text-blue-950' },
  { level: 'competent', label: 'Competent', short: 'C', color: 'bg-green-300 text-green-950' },
  { level: 'proficient', label: 'Proficient', short: 'P', color: 'bg-yellow-300 text-yellow-950' },
  { level: 'expert', label: 'Expert', short: 'E', color: 'bg-red-300 text-red-950' },
] as const;

const levelInfo = (level: string) => COMPETENCY_LEVELS.find((l) => l.level === level);

const EMPTY: HeatmapData = { members: [], skills: [], competencies: [] };

const uniqueSorted = (values: (string | null | undefined)[]): string[] =>
  Array.from(new Set(values.filter((v): v is string => Boolean(v)))).sort((a, b) => a.localeCompare(b));

export const CompetencyHeatmap: React.FC = () => {
  const tz = useTimezone();
  const load = useCallback(() => competencyService.getDepartmentCompetencies(), []);
  const { data, loading, error: loadFailed, reload } = useLoadData(load, EMPTY);
  const [station, setStation] = useState('');
  const [rank, setRank] = useState('');
  const [category, setCategory] = useState('');

  const cellByMemberSkill = useMemo(() => {
    const map = new Map<string, MemberCompetency>();
    for (const c of data.competencies) {
      // Newest first from the API, so the first row seen for a pair wins.
      const key = `${c.user_id}:${c.skill_evaluation_id}`;
      if (!map.has(key)) map.set(key, c);
    }
    return map;
  }, [data.competencies]);

  const stations = useMemo(() => uniqueSorted(data.members.map((m) => m.station)), [data.members]);
  const ranks = useMemo(() => uniqueSorted(data.members.map((m) => m.rank)), [data.members]);
  const categories = useMemo(() => uniqueSorted(data.skills.map((s) => s.category)), [data.skills]);

  const members = data.members.filter((m) => (!station || m.station === station) && (!rank || m.rank === rank));
  const skills = data.skills.filter((s) => !category || s.category === category);

  if (loading) {
    return (
      <div className="flex justify-center py-8" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <section className="space-y-4" aria-labelledby="competency-heatmap-heading">
      <div>
        <h2 id="competency-heatmap-heading" className="text-theme-text-primary text-lg font-semibold">
          Department Readiness
        </h2>
        <p className="text-theme-text-muted text-sm">
          Each member&rsquo;s current level per skill, as recorded by their latest evaluation.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <div>
          <label htmlFor="heatmap-station" className="form-label">
            Station
          </label>
          <select
            id="heatmap-station"
            className="form-input"
            value={station}
            onChange={(e) => setStation(e.target.value)}
          >
            <option value="">All stations</option>
            {stations.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="heatmap-rank" className="form-label">
            Rank
          </label>
          <select id="heatmap-rank" className="form-input" value={rank} onChange={(e) => setRank(e.target.value)}>
            <option value="">All ranks</option>
            {ranks.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="heatmap-category" className="form-label">
            Skill category
          </label>
          <select
            id="heatmap-category"
            className="form-input"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap gap-3" aria-label="Legend">
        {COMPETENCY_LEVELS.map((l) => (
          <span key={l.level} className="text-theme-text-muted flex items-center gap-1 text-xs">
            <span
              className={`inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[10px] font-semibold ${l.color}`}
            >
              {l.short}
            </span>
            {l.label}
          </span>
        ))}
        <span className="text-theme-text-muted flex items-center gap-1 text-xs">
          <span className="border-theme-surface-border inline-flex h-5 min-w-5 items-center justify-center rounded border px-1 text-[10px]">
            —
          </span>
          Not evaluated
        </span>
      </div>

      {loadFailed ? (
        <LoadFailedNotice message="Department readiness could not be loaded." onRetry={reload} />
      ) : skills.length === 0 || members.length === 0 ? (
        <p className="text-theme-text-muted text-sm">
          {data.skills.length === 0
            ? 'No skills are defined yet. Add skill evaluations to start tracking competency levels.'
            : 'No members or skills match these filters.'}
        </p>
      ) : (
        // A members × skills grid is read across and down at once, so it stays a
        // grid on a phone rather than reflowing to cards. It scrolls both ways
        // inside a bounded box: the member column is pinned to the left and the
        // skill names to the top, so a cell deep in the grid can still be read
        // against both. The cells sit 4px apart through their own padding, not
        // border-spacing — spacing would leave gaps in the pinned header row
        // for the coloured cells to show through as they scroll beneath it.
        // Nothing inside takes focus, so the box itself does: without it a
        // keyboard has no way to reach the rows and skills past its edges.
        <ScrollCueRow
          className="max-h-[70dvh] overflow-y-auto"
          data-mobile-scroll-region
          tabIndex={0}
          role="group"
          aria-label="Competency levels by member and skill"
        >
          <table className="min-w-full border-separate border-spacing-0 text-sm">
            <caption className="sr-only">Competency level by member and skill</caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  data-scroll-pin
                  className="text-theme-text-muted surface-opaque sticky top-0 left-0 z-30 p-0.5 pr-2 text-left align-bottom text-xs font-medium"
                >
                  Member
                </th>
                {skills.map((skill) => (
                  <th
                    key={skill.id}
                    scope="col"
                    className="text-theme-text-muted surface-opaque sticky top-0 z-20 max-w-[8rem] p-0.5 text-left align-bottom text-xs font-medium"
                  >
                    {skill.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.user_id}>
                  {/* Capped at 7rem so a phone shows twice as many skills
                      beside it. The name wraps rather than truncating: it is
                      the only thing telling two rows apart, and a tooltip
                      cannot be opened on a touch screen. */}
                  <th
                    scope="row"
                    className="text-theme-text-primary surface-opaque sticky left-0 z-10 p-0.5 pr-2 text-left font-normal"
                  >
                    <span className="block max-w-28 break-words">{member.name}</span>
                  </th>
                  {skills.map((skill) => {
                    const cell = cellByMemberSkill.get(`${member.user_id}:${skill.id}`);
                    const info = cell ? levelInfo(cell.current_level) : undefined;
                    const detail = cell
                      ? [
                          `${member.name} — ${skill.name}: ${info?.label ?? cell.current_level}`,
                          cell.last_evaluated_at ? `Last evaluated ${formatDate(cell.last_evaluated_at, tz)}` : null,
                          cell.next_evaluation_due
                            ? `Re-evaluation due ${formatDate(cell.next_evaluation_due, tz)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join('. ')
                      : `${member.name} — ${skill.name}: not evaluated`;
                    return (
                      <td key={skill.id} title={detail} aria-label={detail} className="p-0.5">
                        <span
                          className={`flex h-8 min-w-10 items-center justify-center rounded text-xs font-semibold ${
                            info ? info.color : 'border-theme-surface-border text-theme-text-muted border'
                          }`}
                        >
                          {info ? info.short : '—'}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollCueRow>
      )}
    </section>
  );
};

export default CompetencyHeatmap;
