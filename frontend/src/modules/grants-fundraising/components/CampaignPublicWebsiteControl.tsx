/**
 * Whether a campaign is listed on the department's public website, and which
 * of its figures the public may see there.
 *
 * Shown on each campaign card. A `fundraising.manage` holder marks a campaign
 * for the website and chooses, separately, its goal, the amount raised and a
 * progress bar; none is shown until it is chosen, and the bar only while the
 * goal is. What is said about donors
 * is a fourth choice: nothing, the number of gifts, or names approved one by
 * one (CampaignPublicNamesReview). The website lists a marked
 * campaign only while it is Active and within its dates, and the website's own fundraising switch
 * is on (Public website settings), which this control does not change.
 */

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Globe } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { FormField } from '@/components/ux/FormField';
import { getErrorMessage } from '@/utils/errorHandling';
import { fundraisingService } from '../services/api';
import { PublicDonorDisplay } from '../types';
import type { FundraisingCampaign } from '../types';
import { CampaignPublicNamesReview } from './CampaignPublicNamesReview';

interface CampaignPublicWebsiteControlProps {
  campaign: FundraisingCampaign;
  canManage: boolean;
  onChanged: () => void;
  /** Donor names of this campaign waiting for review; the server counts them. */
  namesWaiting?: number | undefined;
  onNamesDecided?: (() => void) | undefined;
}

interface Choices {
  publicPageEnabled: boolean;
  publicShowGoal: boolean;
  publicShowRaised: boolean;
  publicShowProgress: boolean;
  publicDonorDisplay: PublicDonorDisplay;
}

type Figure = 'publicShowGoal' | 'publicShowRaised' | 'publicShowProgress';

const FIGURES: readonly { name: Figure; label: string; hint: string }[] = [
  {
    name: 'publicShowGoal',
    label: 'Show the goal',
    hint: 'The amount the campaign is trying to raise. The progress bar needs it.',
  },
  {
    name: 'publicShowRaised',
    label: 'Show the amount raised',
    hint: 'Completed donations, plus what linked fundraising events made after expenses, as this page shows it.',
  },
  {
    name: 'publicShowProgress',
    label: 'Show a progress bar',
    hint: 'How far along the campaign is, as a percentage of its goal. Shown only while the goal is: beside the amount raised it would give a hidden goal away.',
  },
];

const DONOR_CHOICES: readonly { value: PublicDonorDisplay; label: string; hint: string }[] = [
  { value: PublicDonorDisplay.OFF, label: 'Say nothing about donors', hint: 'No count and no names.' },
  {
    value: PublicDonorDisplay.COUNT,
    label: 'Show the number of gifts',
    hint: 'How many completed gifts the campaign has received. Names nobody.',
  },
  {
    value: PublicDonorDisplay.NAMES,
    label: 'Show the names you have approved',
    hint: 'Each name is shown only after it is approved below. Never an amount, and never a gift marked anonymous.',
  },
];

/** What the server accepts as an address (SLUG_PATTERN in public_site_news_service.py). */
const ADDRESS_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const choicesOf = (campaign: FundraisingCampaign): Choices => ({
  publicPageEnabled: campaign.publicPageEnabled,
  publicShowGoal: campaign.publicShowGoal ?? false,
  publicShowRaised: campaign.publicShowRaised ?? false,
  publicShowProgress: campaign.publicShowProgress ?? false,
  publicDonorDisplay: campaign.publicDonorDisplay ?? PublicDonorDisplay.OFF,
});

export const CampaignPublicWebsiteControl: React.FC<CampaignPublicWebsiteControlProps> = ({
  campaign,
  canManage,
  onChanged,
  namesWaiting = 0,
  onNamesDecided,
}) => {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [choices, setChoices] = useState<Choices>(() => choicesOf(campaign));

  const [address, setAddress] = useState(campaign.publicSlug ?? '');
  const [addressError, setAddressError] = useState<string | undefined>();
  const addressFixed = campaign.publicAddressFixed ?? true;

  const start = () => {
    setChoices(choicesOf(campaign));
    setAddress(campaign.publicSlug ?? '');
    setAddressError(undefined);
    setOpen(true);
  };

  const newAddress = address.trim().toLowerCase();
  const addressChanged = !addressFixed && newAddress !== (campaign.publicSlug ?? '');

  const save = async () => {
    if (addressChanged && !ADDRESS_PATTERN.test(newAddress)) {
      setAddressError('Use only lowercase letters, numbers and single hyphens between them.');
      document.getElementById(`campaign-${campaign.id}-address`)?.focus();
      return;
    }
    setSaving(true);
    try {
      // Every choice goes on every save: an omitted one would be left as it
      // was stored, and a figure unticked here would stay public.
      await fundraisingService.updateCampaign(campaign.id, {
        ...choices,
        publicShowProgress: choices.publicShowProgress && choices.publicShowGoal,
        ...(addressChanged ? { publicSlug: newAddress } : {}),
      });
      toast.success(
        choices.publicPageEnabled
          ? 'Campaign is marked for the public website'
          : 'Campaign is not on the public website'
      );
      setOpen(false);
      onChanged();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not change the campaign'));
    } finally {
      setSaving(false);
    }
  };

  const saved = choicesOf(campaign);
  const isDirty =
    addressChanged || (Object.keys(saved) as (keyof Choices)[]).some((key) => saved[key] !== choices[key]);

  return (
    <div className="space-y-1">
      {campaign.publicPageEnabled && (
        <div>
          <span className="badge inline-flex items-center gap-1 bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300">
            <Globe className="h-3 w-3" aria-hidden="true" />
            Marked for the public website
          </span>
          {campaign.status !== 'active' && (
            <p className="text-theme-text-secondary mt-1 text-sm">
              Listed there only while the campaign is Active and within its dates.
            </p>
          )}
          {campaign.publicSlug && (
            <p className="text-theme-text-secondary mt-1 text-sm">
              Its own page on the website: <span className="break-all">/support/{campaign.publicSlug}</span>
            </p>
          )}
        </div>
      )}
      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="touch:min-h-11 text-sm font-medium text-red-800 hover:underline dark:text-red-300"
            aria-label={`Public website for ${campaign.name}`}
            onClick={start}
          >
            Public website
          </button>
          {namesWaiting > 0 && (
            <span className="badge bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
              {namesWaiting} {namesWaiting === 1 ? 'name' : 'names'} to review
            </span>
          )}
        </div>
      )}
      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title={`${campaign.name} on the public website`}
        size="md"
        isDirty={isDirty}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        footer={
          <>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-theme-text-secondary text-sm">
            A marked campaign is listed on the website&rsquo;s Support page with its name and description, and has a
            page of its own there, while it is Active, today is within its start and end dates, and the website lists
            fundraising goals. Each figure below is a separate choice, and so is what is said about donors. Approved
            names are printed on the campaign&rsquo;s own page.
          </p>
          <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              className="form-checkbox"
              checked={choices.publicPageEnabled}
              disabled={saving}
              onChange={(event) => setChoices((prev) => ({ ...prev, publicPageEnabled: event.target.checked }))}
            />
            Show this campaign on the public website
          </label>
          {addressFixed ? (
            campaign.publicSlug && (
              <p className="text-theme-text-secondary text-sm">
                Its address is <span className="break-all">/support/{campaign.publicSlug}</span>. The campaign has been
                listed, so the address no longer changes and links to it keep working.
              </p>
            )
          ) : (
            <FormField
              label="Web address"
              id={`campaign-${campaign.id}-address`}
              hint="The last part of the address, after /support/. It can be changed until the campaign is first listed."
              error={addressError}
            >
              {(field) => (
                <input
                  {...field}
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={100}
                  className="form-input"
                  value={address}
                  disabled={saving}
                  onChange={(event) => {
                    setAddress(event.target.value);
                    setAddressError(undefined);
                  }}
                />
              )}
            </FormField>
          )}
          <fieldset className="space-y-3" disabled={saving || !choices.publicPageEnabled}>
            <legend className="text-theme-text-primary text-sm font-semibold">Figures the public may see</legend>
            {FIGURES.map(({ name, label, hint }) => (
              <div key={name}>
                <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    checked={choices[name] && !(name === 'publicShowProgress' && !choices.publicShowGoal)}
                    disabled={name === 'publicShowProgress' && !choices.publicShowGoal}
                    aria-describedby={`campaign-${campaign.id}-${name}-hint`}
                    onChange={(event) => setChoices((prev) => ({ ...prev, [name]: event.target.checked }))}
                  />
                  {label}
                </label>
                <p id={`campaign-${campaign.id}-${name}-hint`} className="text-theme-text-secondary text-sm">
                  {hint}
                </p>
              </div>
            ))}
          </fieldset>
          <fieldset className="space-y-3" disabled={saving || !choices.publicPageEnabled}>
            <legend className="text-theme-text-primary text-sm font-semibold">Donors</legend>
            {DONOR_CHOICES.map(({ value, label, hint }) => (
              <div key={value}>
                <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    className="form-checkbox rounded-full"
                    name={`campaign-${campaign.id}-donors`}
                    checked={choices.publicDonorDisplay === value}
                    aria-describedby={`campaign-${campaign.id}-donors-${value}-hint`}
                    onChange={() => setChoices((prev) => ({ ...prev, publicDonorDisplay: value }))}
                  />
                  {label}
                </label>
                <p id={`campaign-${campaign.id}-donors-${value}-hint`} className="text-theme-text-secondary text-sm">
                  {hint}
                </p>
              </div>
            ))}
            {choices.publicDonorDisplay !== PublicDonorDisplay.OFF && choices.publicShowRaised && (
              <p className="text-theme-text-secondary text-sm">
                While a campaign has only a few gifts, the amount raised beside a count or a short list of names can
                tell a reader what one person gave.
              </p>
            )}
          </fieldset>
          {open && choices.publicDonorDisplay === PublicDonorDisplay.NAMES && (
            <CampaignPublicNamesReview campaignId={campaign.id} onDecided={onNamesDecided} />
          )}
        </div>
      </Modal>
    </div>
  );
};

export default CampaignPublicWebsiteControl;
