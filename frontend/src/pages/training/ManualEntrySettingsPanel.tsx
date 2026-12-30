/**
 * Manual Entry Settings Panel
 *
 * Admin configuration for the manual shift report feature.
 * Controls which apparatus are available for selection,
 * default start time, and default shift duration.
 *
 * Rendered as a tab/section within the Training Admin page
 * when the scheduling module is disabled.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Loader2, Save, Truck, Clock, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import { trainingModuleConfigService } from '../../services/api';
import { schedulingService } from '../../modules/scheduling/services/api';
import type { ApparatusOption } from '../../modules/scheduling/services/api';
import { LoadFailedNotice } from '../../components/training/LoadFailedNotice';
import { getErrorMessage } from '../../utils/errorHandling';

export const ManualEntrySettingsPanel: React.FC = () => {
  const [allApparatus, setAllApparatus] = useState<ApparatusOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadKey, setLoadKey] = useState(0);
  const [saving, setSaving] = useState(false);

  // Local form state
  const [enabled, setEnabled] = useState(false);
  const [requireApparatus, setRequireApparatus] = useState(true);
  const [selectedApparatusIds, setSelectedApparatusIds] = useState<Set<string>>(new Set());
  const [defaultStartTime, setDefaultStartTime] = useState('');
  const [defaultDuration, setDefaultDuration] = useState<number | ''>('');

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setLoadFailed(false);
      try {
        const [cfg, apparatus] = await Promise.all([
          trainingModuleConfigService.getConfig(),
          schedulingService.getApparatusOptions().then((r) => r.options.filter((o) => o.source !== 'default')),
        ]);
        setAllApparatus(apparatus);
        setEnabled(cfg.manual_entry_enabled);
        setRequireApparatus(cfg.manual_entry_require_apparatus);
        setSelectedApparatusIds(new Set(cfg.manual_entry_apparatus_ids || []));
        setDefaultStartTime(cfg.manual_entry_default_start_time || '');
        setDefaultDuration(cfg.manual_entry_default_duration_hours || '');
      } catch {
        // The form's starting values are not the department's: shown here
        // they could be saved over the settings that did not load.
        setLoadFailed(true);
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [loadKey]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      // Every field the panel owns is sent, cleared ones as [] or null: the
      // update is partial, so an omitted key kept the old value. Unchecking
      // every apparatus ("allow any") kept the old restriction in force.
      // The start time goes out as null, never '', which fails the HH:MM check.
      const updates: Record<string, unknown> = {
        manual_entry_enabled: enabled,
        manual_entry_require_apparatus: requireApparatus,
        manual_entry_apparatus_ids: Array.from(selectedApparatusIds),
        manual_entry_default_start_time: defaultStartTime || null,
        manual_entry_default_duration_hours:
          typeof defaultDuration === 'number' && defaultDuration > 0 ? defaultDuration : null,
      };
      await trainingModuleConfigService.updateConfig(updates);
      toast.success('Settings saved');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSaving(false);
    }
  }, [enabled, requireApparatus, selectedApparatusIds, defaultStartTime, defaultDuration]);

  const toggleApparatus = (id: string) => {
    setSelectedApparatusIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (loadFailed) {
    return (
      <LoadFailedNotice
        message="The manual entry settings could not be loaded."
        onRetry={() => setLoadKey((key) => key + 1)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="split-row gap-3 sm:items-center">
        <div className="split-row-main">
          <h2 className="text-theme-text-primary text-lg font-semibold">Manual Shift Entry</h2>
          <p className="text-theme-text-muted mt-1 text-sm">
            Configure the manual shift report form for departments without the scheduling module.
          </p>
        </div>
        <button
          onClick={() => {
            void handleSave();
          }}
          disabled={saving}
          className="split-row-aside btn-primary inline-flex shrink-0 items-center gap-2 self-start text-sm font-medium sm:self-auto"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save Settings
        </button>
      </div>

      {/* Enable toggle */}
      <div className="card p-4">
        <label className="flex cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="form-checkbox"
          />
          <div>
            <span className="text-theme-text-primary text-sm font-medium">Enable Manual Shift Entry</span>
            <p className="text-theme-text-muted text-xs">
              Allow officers to log shift hours without linking to a shift record.
            </p>
          </div>
        </label>
      </div>

      {enabled && (
        <>
          {/* Apparatus configuration */}
          <div className="card space-y-4 p-4">
            <div className="flex items-center gap-2">
              <Truck className="text-theme-text-muted h-4 w-4" />
              <h3 className="text-theme-text-primary text-sm font-medium">Apparatus</h3>
            </div>

            <label className="flex cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={requireApparatus}
                onChange={(e) => setRequireApparatus(e.target.checked)}
                className="form-checkbox"
              />
              <span className="text-theme-text-secondary text-sm">Require apparatus selection on the form</span>
            </label>

            <div>
              <p className="text-theme-text-secondary mb-2 text-sm">
                Select which apparatus are available for manual entry. Leave all unchecked to allow any active
                apparatus.
              </p>
              {allApparatus.length === 0 ? (
                <p className="text-theme-text-muted py-2 text-sm">
                  No apparatus configured. Add apparatus in the scheduling settings.
                </p>
              ) : (
                <div className="grid max-h-60 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                  {allApparatus.map((a) => (
                    <label
                      key={a.id || a.name}
                      className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 transition-colors ${
                        selectedApparatusIds.has(a.id || '')
                          ? 'border-theme-accent-blue/40 bg-theme-accent-blue-muted'
                          : 'border-theme-surface-border hover:bg-theme-surface-hover'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedApparatusIds.has(a.id || '')}
                        onChange={() => toggleApparatus(a.id || '')}
                        className="form-checkbox"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="text-theme-text-primary text-sm">{a.name}</span>
                        {a.unit_number && (
                          <span className="text-theme-text-muted ml-1.5 text-xs">({a.unit_number})</span>
                        )}
                        <span className="text-theme-text-muted block text-xs capitalize">{a.apparatus_type}</span>
                      </div>
                      {selectedApparatusIds.has(a.id || '') && (
                        <Check className="text-theme-accent-blue h-4 w-4 shrink-0" />
                      )}
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Default times */}
          <div className="card space-y-4 p-4">
            <div className="flex items-center gap-2">
              <Clock className="text-theme-text-muted h-4 w-4" />
              <h3 className="text-theme-text-primary text-sm font-medium">Default Shift Times</h3>
            </div>
            <p className="text-theme-text-muted text-sm">
              Pre-fill the start time and shift duration to speed up data entry. Officers can always override these.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="manual-entry-start-time"
                  className="text-theme-text-secondary mb-1 block text-xs font-medium"
                >
                  Default Start Time
                </label>
                <input
                  id="manual-entry-start-time"
                  type="time"
                  value={defaultStartTime}
                  onChange={(e) => setDefaultStartTime(e.target.value)}
                  className="form-input text-sm"
                  placeholder="e.g. 08:00"
                />
              </div>
              <div>
                <label
                  htmlFor="manual-entry-duration"
                  className="text-theme-text-secondary mb-1 block text-xs font-medium"
                >
                  Default Shift Duration (hours)
                </label>
                <input
                  inputMode="decimal"
                  id="manual-entry-duration"
                  type="number"
                  min="0.5"
                  max="48"
                  step="0.5"
                  value={defaultDuration}
                  onChange={(e) => setDefaultDuration(parseFloat(e.target.value) || '')}
                  className="form-input text-sm"
                  placeholder="e.g. 24"
                />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default ManualEntrySettingsPanel;
