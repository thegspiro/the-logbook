import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { Users, Shield, Plus, Trash2, AlertCircle, Phone, Mail, User } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  OnboardingHeader,
  ProgressIndicator,
  BackButton,
  ResetProgressButton,
  ErrorAlert,
  AutoSaveNotification,
} from '../components';
import { useApiRequest } from '../hooks';
import { useOnboardingStore } from '../store';
import { apiClient } from '../services/api-client';
import { isValidEmail, isValidPhoneNumber } from '../utils/validation';
import { useRanks } from '../../../hooks/useRanks';
import { RankOptions } from '../../../components/RankOptions';
import { nextStepName, nextStepPath, previousStepPath } from '../config/steps';

interface ITTeamMember {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  /**
   * Operational rank, optional.
   *
   * The rank ladder is edited on Ranks & Positions, which comes before this
   * step, so this offers the ladder as the department left it there. A rank picked here and then removed from the
   * ladder is dropped at completion rather than failing setup: an optional
   * field must not be able to block the final Continue.
   */
  rank?: string;
}

const ITTeamBackupAccess: React.FC = () => {
  const navigate = useNavigate();
  const departmentName = useOnboardingStore((state) => state.departmentName);
  const logoPreview = useOnboardingStore((state) => state.logoData);
  const lastSaved = useOnboardingStore((state) => state.lastSaved);
  const { execute, isLoading: isSaving, error, canRetry, clearError } = useApiRequest();

  // Use Zustand store for persisted IT Team data
  const itTeam = useOnboardingStore((state) => state.itTeamMembers);
  const setItTeam = useOnboardingStore((state) => state.setITTeamMembers);
  const backupEmail = useOnboardingStore((state) => state.backupEmail);
  const setBackupEmail = useOnboardingStore((state) => state.setBackupEmail);
  const backupPhone = useOnboardingStore((state) => state.backupPhone);
  const setBackupPhone = useOnboardingStore((state) => state.setBackupPhone);
  const secondaryAdminEmail = useOnboardingStore((state) => state.secondaryAdminEmail);
  const setSecondaryAdminEmail = useOnboardingStore((state) => state.setSecondaryAdminEmail);

  // The backup recovery address must differ from the System Owner's.
  const systemOwnerEmail = useOnboardingStore((state) => state.systemOwnerEmail);

  // The ladder as it stands now. The System Owner is signed in from the
  // previous step, so this reads the organization's real ranks rather than a
  // hardcoded list — and it seeds the agency defaults on first load.
  const { rankOptions, loading: ranksLoading, failed: ranksFailed, refetch: refetchRanks } = useRanks();

  // Validation errors (local state - no need to persist)
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Which action the error banner's Retry repeats — a failed Skip must not
  // retry as a Continue, which would validate the form it was skipping.
  const [lastAction, setLastAction] = useState<'submit' | 'skip'>('submit');

  useEffect(() => {
    if (!departmentName) {
      void navigate('/onboarding/start');
      return;
    }

    // Fill a blank first IT contact from the System Owner when the step opens.
    // Read from the store rather than the render's values: the prefill must
    // not run again as the contact list is edited, or clearing the first
    // contact's name and email would put the owner straight back.
    const state = useOnboardingStore.getState();
    const members = state.itTeamMembers;
    const primary = members[0];
    if (state.systemOwnerFirstName && primary && !primary.name && !primary.email) {
      const updatedPrimary: ITTeamMember = {
        ...primary,
        name: `${state.systemOwnerFirstName} ${state.systemOwnerLastName}`.trim(),
        email: state.systemOwnerEmail,
        role: 'IT Manager',
      };
      state.setITTeamMembers([updatedPrimary, ...members.slice(1)]);
    }
  }, [navigate, departmentName]);

  const addITMember = () => {
    const newMember: ITTeamMember = {
      id: Date.now().toString(),
      name: '',
      email: '',
      phone: '',
      role: 'IT Support',
    };
    setItTeam([...itTeam, newMember]);
  };

  const removeITMember = (id: string) => {
    if (itTeam.length > 1) {
      setItTeam(itTeam.filter((member) => member.id !== id));
    }
  };

  const updateITMember = (id: string, field: keyof ITTeamMember, value: string) => {
    setItTeam(itTeam.map((member) => (member.id === id ? { ...member, [field]: value } : member)));
  };

  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};

    // Validate primary IT contact (first member)
    const primaryContact = itTeam[0];
    if (!primaryContact) {
      newErrors.primaryName = 'Primary contact is required';
      newErrors.primaryEmail = 'Primary contact email is required';
      newErrors.primaryPhone = 'Primary contact phone is required';
    } else {
      if (!primaryContact.name.trim()) {
        newErrors.primaryName = 'Primary contact name is required';
      }
      if (!primaryContact.email.trim()) {
        newErrors.primaryEmail = 'Primary contact email is required';
      } else if (!isValidEmail(primaryContact.email)) {
        newErrors.primaryEmail = 'Enter a valid email address';
      }
      if (!primaryContact.phone.trim()) {
        newErrors.primaryPhone = 'Primary contact phone is required';
      } else if (!isValidPhoneNumber(primaryContact.phone)) {
        newErrors.primaryPhone = 'Enter a valid phone number';
      }
    }

    // Validate backup email
    if (!backupEmail.trim()) {
      newErrors.backupEmail = 'Backup recovery email is required';
    } else if (!isValidEmail(backupEmail)) {
      newErrors.backupEmail = 'Enter a valid email address';
    } else if (systemOwnerEmail.trim() && backupEmail.trim().toLowerCase() === systemOwnerEmail.trim().toLowerCase()) {
      // A recovery address is for when the administrator's own mailbox is
      // lost; the same mailbox recovers nothing (workflow review W01-12).
      newErrors.backupEmail = 'Use a different email than the administrator account';
    }

    // Validate backup phone
    if (!backupPhone.trim()) {
      newErrors.backupPhone = 'Backup phone number is required';
    } else if (!isValidPhoneNumber(backupPhone)) {
      newErrors.backupPhone = 'Enter a valid phone number';
    }

    // Validate secondary admin email (optional but must be valid if provided)
    if (secondaryAdminEmail && !isValidEmail(secondaryAdminEmail)) {
      newErrors.secondaryAdminEmail = 'Enter a valid email address';
    }

    // Validate additional IT members
    itTeam.slice(1).forEach((member, index) => {
      if (member.name || member.email || member.phone) {
        // If any field is filled, all should be filled
        if (!member.name.trim()) {
          newErrors[`member${index + 1}Name`] = 'Name is required';
        }
        if (!member.email.trim()) {
          newErrors[`member${index + 1}Email`] = 'Email is required';
        } else if (!isValidEmail(member.email)) {
          newErrors[`member${index + 1}Email`] = 'Enter a valid email address';
        }
        if (!member.phone.trim()) {
          newErrors[`member${index + 1}Phone`] = 'Phone is required';
        } else if (!isValidPhoneNumber(member.phone)) {
          newErrors[`member${index + 1}Phone`] = 'Enter a valid phone number';
        }
      }
    });

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) {
      return;
    }

    setErrors({});
    setLastAction('submit');

    // Prepare data to save
    const itTeamData = {
      it_team: itTeam
        .filter((member) => member.name && member.email && member.phone)
        .map((member) => ({
          name: member.name,
          email: member.email,
          phone: member.phone,
          role: member.role,
          rank: member.rank || '',
        })),
      backup_access: {
        email: backupEmail,
        phone: backupPhone,
        secondary_admin_email: secondaryAdminEmail || undefined,
      },
    };

    const { data: _data, error: apiError } = await execute(
      async () => {
        const response = await apiClient.saveITTeam(itTeamData);

        if (response.error) {
          throw new Error(response.error);
        }

        toast.success('IT contacts saved');
        void navigate(nextStepPath('it_team'));
        return response;
      },
      {
        step: 'IT Team & Backup Access',
        action: 'Save IT team and backup access info',
      }
    );

    if (apiError) {
      return;
    }
  };

  // The step is optional (config/steps.ts, and `required: False` on the
  // backend), and the sidebar tells the admin "Skip is a complete answer" —
  // so there has to be a Skip. It saves an empty step rather than merely
  // navigating, so contacts entered on an earlier pass and then abandoned
  // are not carried into setup completion, where each becomes an account.
  const handleSkip = async () => {
    clearError();
    setErrors({});
    setLastAction('skip');
    await execute(
      async () => {
        const response = await apiClient.saveITTeam({ it_team: [], backup_access: {} });
        if (response.error) {
          throw new Error(response.error);
        }
        // The form prefills the owner as the primary contact; left in the
        // store, the send-off summary counted that contact although none was
        // saved.
        setItTeam([{ id: '1', name: '', email: '', phone: '', role: 'Primary IT Contact' }]);
        void navigate(nextStepPath('it_team'));
        return response;
      },
      {
        step: 'IT Team & Backup Access',
        action: 'Skip IT team and backup access',
      }
    );
  };

  const currentYear = new Date().getFullYear();

  return (
    <div className="from-theme-bg-from via-theme-bg-via to-theme-bg-to safe-top flex min-h-screen flex-col bg-linear-to-br">
      <OnboardingHeader
        departmentName={departmentName}
        logoPreview={logoPreview}
        icon={<Mail aria-hidden="true" className="h-6 w-6 text-white" />}
      />

      <main id="main-content" tabIndex={-1} className="flex flex-1 items-center justify-center p-4 py-8">
        <div className="w-full max-w-4xl">
          {/* Navigation Buttons */}
          <div className="mb-6 flex items-center justify-between">
            <BackButton to={previousStepPath('it_team')} />
            <ResetProgressButton />
          </div>

          {/* Page Header */}
          <div className="mb-8 text-center">
            <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-cyan-600">
              <Users aria-hidden="true" className="h-8 w-8 text-white" />
            </div>
            <h2 className="text-theme-text-primary mb-3 text-4xl font-bold md:text-5xl">IT & Backup Contacts</h2>
            <p className="text-theme-text-secondary mb-2 text-xl">
              Who to contact when something goes wrong with The Logbook
            </p>
            <p className="text-theme-text-muted text-sm">
              Optional. Choose Skip for now if your department has no IT contact.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              void handleSubmit(e);
            }}
            className="space-y-6"
          >
            {/* IT Team Section */}
            <div className="card p-6">
              <div className="split-row mb-4 gap-3 sm:items-center">
                <div className="split-row-main flex items-center space-x-3">
                  <Users aria-hidden="true" className="text-theme-accent-cyan h-6 w-6 shrink-0" />
                  <h3 className="text-theme-text-primary text-xl font-bold">IT Team Contacts</h3>
                </div>
                <button
                  type="button"
                  onClick={addITMember}
                  className="split-row-aside touch-target-phone flex shrink-0 items-center space-x-2 self-start rounded-lg bg-cyan-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-cyan-800 sm:self-auto"
                >
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  <span>Add Member</span>
                </button>
              </div>

              <p className="text-theme-text-muted mb-6 text-sm">
                The first person listed is the primary contact, and every contact is emailed whenever a member asks to
                reset their password. Anyone without an account gets a member account when setup finishes — no password
                is sent, so they sign in by choosing <strong>Forgot your password?</strong> once email is set up. Give
                them a position from Members afterwards if they need administrative access.
              </p>

              {itTeam.map((member, index) => (
                <div key={member.id} className="card-secondary mb-4 p-4">
                  <div className="mb-4 flex items-center justify-between">
                    <h4 className="text-theme-text-primary flex items-center font-semibold">
                      <User aria-hidden="true" className="mr-2 h-4 w-4" />
                      {index === 0 ? 'Primary IT Contact' : `IT Team Member ${index + 1}`}
                      {index === 0 && <span className="text-theme-accent-red ml-2 text-xs">*Required</span>}
                    </h4>
                    {index > 0 && (
                      <button
                        type="button"
                        onClick={() => removeITMember(member.id)}
                        className="text-theme-accent-red hover:text-theme-accent-red transition-colors"
                        aria-label="Remove team member"
                      >
                        <Trash2 aria-hidden="true" className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    {/* Name */}
                    <div>
                      <label
                        htmlFor={`it-contact-${member.id}-name`}
                        className="text-theme-text-secondary mb-2 block text-sm font-medium"
                      >
                        Full Name {index === 0 && <span className="text-theme-accent-red">*</span>}
                      </label>
                      <input
                        id={`it-contact-${member.id}-name`}
                        type="text"
                        value={member.name}
                        onChange={(e) => updateITMember(member.id, 'name', e.target.value)}
                        className={`bg-theme-input-bg text-theme-text-primary placeholder-theme-text-muted w-full rounded-lg border px-4 py-3 transition focus:ring-2 focus:outline-hidden ${
                          errors[index === 0 ? 'primaryName' : `member${index}Name`]
                            ? 'border-theme-accent-red focus:ring-theme-focus-ring'
                            : 'border-theme-input-border focus:ring-theme-focus-ring'
                        }`}
                        placeholder="John Doe"
                      />
                      {errors[index === 0 ? 'primaryName' : `member${index}Name`] && (
                        <p className="text-theme-accent-red mt-1 text-sm">
                          {errors[index === 0 ? 'primaryName' : `member${index}Name`]}
                        </p>
                      )}
                    </div>

                    {/* Role */}
                    <div>
                      <label
                        htmlFor={`it-contact-${member.id}-role`}
                        className="text-theme-text-secondary mb-2 block text-sm font-medium"
                      >
                        Role/Title
                      </label>
                      <input
                        id={`it-contact-${member.id}-role`}
                        type="text"
                        value={member.role}
                        onChange={(e) => updateITMember(member.id, 'role', e.target.value)}
                        className="form-input placeholder-theme-text-muted py-3 transition"
                        placeholder="IT Manager"
                      />
                    </div>

                    {/* Operational rank */}
                    <div role="group" aria-label="Operational Rank">
                      <span className="text-theme-text-secondary mb-2 block text-sm font-medium">Operational Rank</span>
                      {/* A failed read renders as an empty list, which is
                          indistinguishable from a department with no ranks —
                          and here that reads as a valid "No rank" choice, so
                          every contact would be created without the rank the
                          administrator meant to give them. Say the list is
                          missing instead. */}
                      {ranksFailed && !ranksLoading ? (
                        <div className="alert-warning" role="alert">
                          <p className="text-theme-text-primary text-sm font-medium">
                            The rank list could not be loaded.
                          </p>
                          <p className="text-theme-text-muted mt-1 text-sm">
                            Nothing has changed — your ranks just could not be shown. Try again, or leave this and set
                            it after setup under Members → Settings → Operational Ranks.
                          </p>
                          <button
                            type="button"
                            className="btn-secondary mobile-touch-target mt-3 px-4 text-sm font-medium"
                            onClick={() => {
                              void refetchRanks();
                            }}
                          >
                            Try again
                          </button>
                        </div>
                      ) : (
                        <>
                          <select
                            value={member.rank ?? ''}
                            onChange={(e) => updateITMember(member.id, 'rank', e.target.value)}
                            className="form-input py-3 transition"
                            disabled={ranksLoading}
                            aria-label={`Operational rank for IT contact ${index + 1}`}
                          >
                            <option value="">{ranksLoading ? 'Loading ranks…' : 'No rank'}</option>
                            <RankOptions options={rankOptions} />
                          </select>
                          <p className="text-theme-text-muted mt-1 text-xs">
                            Optional. The ranks themselves are edited under Members → Settings → Operational Ranks.
                          </p>
                        </>
                      )}
                    </div>

                    {/* Email */}
                    <div>
                      <label
                        htmlFor={`it-contact-${member.id}-email`}
                        className="text-theme-text-secondary mb-2 block text-sm font-medium"
                      >
                        Email {index === 0 && <span className="text-theme-accent-red">*</span>}
                      </label>
                      <input
                        autoComplete="off"
                        spellCheck={false}
                        id={`it-contact-${member.id}-email`}
                        type="email"
                        value={member.email}
                        onChange={(e) => updateITMember(member.id, 'email', e.target.value)}
                        className={`bg-theme-input-bg text-theme-text-primary placeholder-theme-text-muted w-full rounded-lg border px-4 py-3 transition focus:ring-2 focus:outline-hidden ${
                          errors[index === 0 ? 'primaryEmail' : `member${index}Email`]
                            ? 'border-theme-accent-red focus:ring-theme-focus-ring'
                            : 'border-theme-input-border focus:ring-theme-focus-ring'
                        }`}
                        placeholder="john@example.com"
                      />
                      {errors[index === 0 ? 'primaryEmail' : `member${index}Email`] && (
                        <p className="text-theme-accent-red mt-1 text-sm">
                          {errors[index === 0 ? 'primaryEmail' : `member${index}Email`]}
                        </p>
                      )}
                    </div>

                    {/* Phone */}
                    <div>
                      <label
                        htmlFor={`it-contact-${member.id}-phone`}
                        className="text-theme-text-secondary mb-2 block text-sm font-medium"
                      >
                        Phone {index === 0 && <span className="text-theme-accent-red">*</span>}
                      </label>
                      <input
                        autoComplete="off"
                        id={`it-contact-${member.id}-phone`}
                        type="tel"
                        value={member.phone}
                        onChange={(e) => updateITMember(member.id, 'phone', e.target.value)}
                        className={`bg-theme-input-bg text-theme-text-primary placeholder-theme-text-muted w-full rounded-lg border px-4 py-3 transition focus:ring-2 focus:outline-hidden ${
                          errors[index === 0 ? 'primaryPhone' : `member${index}Phone`]
                            ? 'border-theme-accent-red focus:ring-theme-focus-ring'
                            : 'border-theme-input-border focus:ring-theme-focus-ring'
                        }`}
                        placeholder="(555) 123-4567"
                      />
                      {errors[index === 0 ? 'primaryPhone' : `member${index}Phone`] && (
                        <p className="text-theme-accent-red mt-1 text-sm">
                          {errors[index === 0 ? 'primaryPhone' : `member${index}Phone`]}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Backup Access Section */}
            <div className="card p-6">
              <div className="mb-4 flex items-center space-x-3">
                <Shield aria-hidden="true" className="text-theme-alert-warning-icon h-6 w-6" />
                <h3 className="text-theme-text-primary text-xl font-bold">Backup Access Methods</h3>
              </div>

              <div className="alert-warning mb-6">
                <div className="flex items-start space-x-3">
                  <AlertCircle className="text-theme-alert-warning-icon mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <p className="text-theme-alert-warning-title mb-1 text-sm font-medium">Recovery contacts</p>
                    <p className="text-theme-alert-warning-text text-sm">
                      Saved with your organization settings so someone can be reached if the administrator account is
                      locked or its password is lost. The Logbook does not contact these automatically. Keep them
                      current.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                {/* Backup Recovery Email */}
                <div>
                  <label htmlFor="backup-email" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                    Backup Recovery Email <span className="text-theme-accent-red">*</span>
                  </label>
                  <div className="relative">
                    <Mail
                      aria-hidden="true"
                      className="text-theme-text-muted absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2"
                    />
                    <input
                      autoComplete="off"
                      spellCheck={false}
                      id="backup-email"
                      type="email"
                      value={backupEmail}
                      onChange={(e) => setBackupEmail(e.target.value)}
                      className={`form-input placeholder-theme-text-muted py-3 pr-4 pl-12 transition ${errors.backupEmail ? 'border-theme-accent-red focus:ring-theme-focus-ring' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                      placeholder="backup-admin@example.com"
                    />
                  </div>
                  {errors.backupEmail && <p className="text-theme-accent-red mt-1 text-sm">{errors.backupEmail}</p>}
                  <p className="text-theme-text-muted mt-1 text-xs">
                    Use a different email than the primary admin account
                  </p>
                </div>

                {/* Backup Phone */}
                <div>
                  <label htmlFor="backup-phone" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                    Backup Phone Number <span className="text-theme-accent-red">*</span>
                  </label>
                  <div className="relative">
                    <Phone
                      aria-hidden="true"
                      className="text-theme-text-muted absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2"
                    />
                    <input
                      autoComplete="off"
                      id="backup-phone"
                      type="tel"
                      value={backupPhone}
                      onChange={(e) => setBackupPhone(e.target.value)}
                      className={`form-input placeholder-theme-text-muted py-3 pr-4 pl-12 transition ${errors.backupPhone ? 'border-theme-accent-red focus:ring-theme-focus-ring' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                      placeholder="(555) 987-6543"
                    />
                  </div>
                  {errors.backupPhone && <p className="text-theme-accent-red mt-1 text-sm">{errors.backupPhone}</p>}
                  <p className="text-theme-text-muted mt-1 text-xs">A number to reach you if you are locked out</p>
                </div>

                {/* Secondary Admin Email (Optional) */}
                <div>
                  <label
                    htmlFor="secondary-admin-email"
                    className="text-theme-text-secondary mb-2 block text-sm font-medium"
                  >
                    Secondary Admin Email <span className="text-theme-text-muted">(Optional)</span>
                  </label>
                  <div className="relative">
                    <User
                      aria-hidden="true"
                      className="text-theme-text-muted absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2"
                    />
                    <input
                      autoComplete="off"
                      spellCheck={false}
                      id="secondary-admin-email"
                      type="email"
                      value={secondaryAdminEmail}
                      onChange={(e) => setSecondaryAdminEmail(e.target.value)}
                      className={`form-input placeholder-theme-text-muted py-3 pr-4 pl-12 transition ${errors.secondaryAdminEmail ? 'border-theme-accent-red focus:ring-theme-focus-ring' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                      placeholder="secondary-admin@example.com"
                    />
                  </div>
                  {errors.secondaryAdminEmail && (
                    <p className="text-theme-accent-red mt-1 text-sm">{errors.secondaryAdminEmail}</p>
                  )}
                  <p className="text-theme-text-muted mt-1 text-xs">
                    Another person who can help if you are locked out
                  </p>
                </div>
              </div>
            </div>

            {/* Submit Button */}
            <div className="mx-auto max-w-md">
              {error && (
                <div className="mb-6">
                  <ErrorAlert
                    message={error}
                    canRetry={canRetry}
                    onRetry={() => {
                      if (lastAction === 'skip') {
                        void handleSkip();
                        return;
                      }
                      void handleSubmit({ preventDefault: () => {} } as React.FormEvent);
                    }}
                    onDismiss={clearError}
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={isSaving}
                className={`w-full rounded-lg px-8 py-4 text-lg font-semibold transition duration-300 ${
                  isSaving
                    ? 'bg-theme-surface text-theme-text-muted cursor-not-allowed'
                    : 'transform bg-linear-to-r from-red-700 to-orange-700 text-white shadow-lg hover:scale-105 hover:from-red-800 hover:to-orange-800 hover:shadow-xl'
                }`}
              >
                {isSaving ? 'Saving...' : `Continue to ${nextStepName('it_team')}`}
              </button>
              <button
                type="button"
                onClick={() => void handleSkip()}
                disabled={isSaving}
                className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover mobile-touch-target mt-3 w-full rounded-lg border px-4 py-3 transition-colors disabled:opacity-50"
              >
                Skip for now
              </button>
            </div>

            {/* Progress Indicator */}
            <ProgressIndicator step="it_team" className="border-theme-nav-border mt-6 border-t pt-6" />
            <AutoSaveNotification showTimestamp lastSaved={lastSaved} className="mt-4" />
          </form>
        </div>
      </main>

      <footer className="bg-theme-nav-bg border-theme-nav-border border-t px-6 py-4 backdrop-blur-xs">
        <div className="mx-auto max-w-7xl text-center">
          <p className="text-theme-text-secondary text-sm">
            © {currentYear} {departmentName}. All rights reserved.
          </p>
          <p className="text-theme-text-muted mt-1 text-xs">Powered by The Logbook</p>
        </div>
      </footer>
    </div>
  );
};

export default ITTeamBackupAccess;
