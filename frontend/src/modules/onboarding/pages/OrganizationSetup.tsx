import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router';
import {
  Building2,
  Upload,
  MapPin,
  Phone,
  Mail,
  FileText,
  ChevronDown,
  ChevronUp,
  X,
  Check,
  AlertCircle,
  Image as ImageIcon,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { isValidImageFile } from '../utils/validation';
import { apiClient } from '../services/api-client';
import { useOnboardingSession } from '../hooks/useOnboardingSession';
import { getErrorMessage } from '@/utils/errorHandling';
import { useApiRequest, useUnsavedChanges, useFormChanged } from '../hooks';
import { ProgressIndicator, LoadingOverlay, ErrorAlert, BackButton, ThemeToggle } from '../components';
import { HelpLink } from '../../../components/HelpLink';
// OrganizationType comes from the store rather than being re-declared here: the
// position step reads it back to offer the list the backend seeds, so the two
// have to be one union.
import { useOnboardingStore, type OrganizationType } from '../store';
import { membershipIdPayload } from './memberNumbering';
import { nextStepPath } from '../config/steps';

// Types
type IdentifierType = 'fdid' | 'state_id' | 'department_id';

interface AddressData {
  line1: string;
  line2: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
}

interface OrganizationFormData {
  // Basic Info
  name: string;
  organizationType: OrganizationType;
  timezone: string;
  // Contact Info
  phone: string;
  fax: string;
  email: string;
  website: string;
  // Addresses
  mailingAddress: AddressData;
  physicalAddressSame: boolean;
  physicalAddress: AddressData;
  // Identifiers
  identifierType: IdentifierType;
  fdid: string;
  stateId: string;
  departmentId: string;
  /**
   * Whether members carry a number, and where the sequence starts.
   *
   * Asked in step 1 and not on a members screen because the counter only
   * numbers members created after it is switched on. The administrator account
   * arrives in the next step and the IT team later on, so a department that answered
   * this later ended up with its first accounts holding no number and the
   * roster import starting at the number they should have had.
   */
  memberNumbersEnabled: boolean;
  memberNumberPrefix: string;
  memberNumberStart: string;
  // Additional Info
  county: string;
  foundedYear: string;
  logo: string | null;
}

// US States for dropdown
const US_STATES = [
  { value: 'AL', label: 'Alabama' },
  { value: 'AK', label: 'Alaska' },
  { value: 'AZ', label: 'Arizona' },
  { value: 'AR', label: 'Arkansas' },
  { value: 'CA', label: 'California' },
  { value: 'CO', label: 'Colorado' },
  { value: 'CT', label: 'Connecticut' },
  { value: 'DE', label: 'Delaware' },
  { value: 'FL', label: 'Florida' },
  { value: 'GA', label: 'Georgia' },
  { value: 'HI', label: 'Hawaii' },
  { value: 'ID', label: 'Idaho' },
  { value: 'IL', label: 'Illinois' },
  { value: 'IN', label: 'Indiana' },
  { value: 'IA', label: 'Iowa' },
  { value: 'KS', label: 'Kansas' },
  { value: 'KY', label: 'Kentucky' },
  { value: 'LA', label: 'Louisiana' },
  { value: 'ME', label: 'Maine' },
  { value: 'MD', label: 'Maryland' },
  { value: 'MA', label: 'Massachusetts' },
  { value: 'MI', label: 'Michigan' },
  { value: 'MN', label: 'Minnesota' },
  { value: 'MS', label: 'Mississippi' },
  { value: 'MO', label: 'Missouri' },
  { value: 'MT', label: 'Montana' },
  { value: 'NE', label: 'Nebraska' },
  { value: 'NV', label: 'Nevada' },
  { value: 'NH', label: 'New Hampshire' },
  { value: 'NJ', label: 'New Jersey' },
  { value: 'NM', label: 'New Mexico' },
  { value: 'NY', label: 'New York' },
  { value: 'NC', label: 'North Carolina' },
  { value: 'ND', label: 'North Dakota' },
  { value: 'OH', label: 'Ohio' },
  { value: 'OK', label: 'Oklahoma' },
  { value: 'OR', label: 'Oregon' },
  { value: 'PA', label: 'Pennsylvania' },
  { value: 'RI', label: 'Rhode Island' },
  { value: 'SC', label: 'South Carolina' },
  { value: 'SD', label: 'South Dakota' },
  { value: 'TN', label: 'Tennessee' },
  { value: 'TX', label: 'Texas' },
  { value: 'UT', label: 'Utah' },
  { value: 'VT', label: 'Vermont' },
  { value: 'VA', label: 'Virginia' },
  { value: 'WA', label: 'Washington' },
  { value: 'WV', label: 'West Virginia' },
  { value: 'WI', label: 'Wisconsin' },
  { value: 'WY', label: 'Wyoming' },
  { value: 'DC', label: 'District of Columbia' },
];

// US Timezones
const US_TIMEZONES = [
  { value: 'America/New_York', label: 'Eastern Time (ET)' },
  { value: 'America/Chicago', label: 'Central Time (CT)' },
  { value: 'America/Denver', label: 'Mountain Time (MT)' },
  { value: 'America/Phoenix', label: 'Arizona (No DST)' },
  { value: 'America/Los_Angeles', label: 'Pacific Time (PT)' },
  { value: 'America/Anchorage', label: 'Alaska Time (AKT)' },
  { value: 'Pacific/Honolulu', label: 'Hawaii Time (HT)' },
];

const emptyAddress: AddressData = {
  line1: '',
  line2: '',
  city: '',
  state: '',
  zipCode: '',
  country: 'USA',
};

const initialFormData: OrganizationFormData = {
  name: '',
  organizationType: 'fire_department',
  timezone: 'America/New_York',
  phone: '',
  fax: '',
  email: '',
  website: '',
  mailingAddress: { ...emptyAddress },
  physicalAddressSame: true,
  physicalAddress: { ...emptyAddress },
  identifierType: 'department_id',
  fdid: '',
  stateId: '',
  departmentId: '',
  memberNumbersEnabled: false,
  memberNumberPrefix: '',
  memberNumberStart: '1',
  county: '',
  foundedYear: '',
  logo: null,
};

// Section Header Component
const SectionHeader: React.FC<{
  title: string;
  icon: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  required?: boolean;
  isComplete?: boolean;
}> = ({ title, icon, expanded, onToggle, required, isComplete }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-expanded={expanded}
    className="bg-theme-surface hover:bg-theme-surface-hover flex w-full items-center justify-between rounded-lg p-4 transition-colors"
  >
    <div className="flex items-center gap-3">
      <span className="text-theme-accent-red">{icon}</span>
      <span className="text-theme-text-primary font-semibold">{title}</span>
      {required && !isComplete && <span className="text-theme-accent-red text-sm">*</span>}
      {isComplete && <Check aria-hidden="true" className="text-theme-accent-green ml-2 h-5 w-5" />}
    </div>
    {expanded ? (
      <ChevronUp className="text-theme-text-muted h-5 w-5" />
    ) : (
      <ChevronDown className="text-theme-text-muted h-5 w-5" />
    )}
  </button>
);

const hasHttpScheme = (value: string): boolean => /^https?:\/\//i.test(value);

const isWebsiteAddress = (value: string): boolean => {
  if (/\s/.test(value)) return false;
  try {
    const { hostname } = new URL(hasHttpScheme(value) ? value : `https://${value}`);
    return /^([a-z\d-]+\.)+[a-z\d-]{2,}$/i.test(hostname);
  } catch {
    return false;
  }
};

// A field's hint and its error, in the order they are shown, as the ids that
// describe it to a screen reader.
const describedBy = (id: string, helpText?: string, error?: string): string | undefined =>
  [helpText ? `${id}-help` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;

// Input Field Component
const InputField: React.FC<{
  label: string;
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string | undefined;
  type?: string | undefined;
  required?: boolean | undefined;
  maxLength?: number | undefined;
  helpText?: string | undefined;
  error?: string | undefined;
  onBlur?: (() => void) | undefined;
}> = ({ label, id, value, onChange, placeholder, type = 'text', required, maxLength, helpText, error, onBlur }) => (
  <div>
    <label htmlFor={id} className="text-theme-text-secondary mb-1 block text-sm font-medium">
      {label} {required && <span className="text-theme-accent-red">*</span>}
    </label>
    <input
      type={type}
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      placeholder={placeholder}
      maxLength={maxLength}
      className={`form-input px-3 focus:border-transparent ${error ? 'border-theme-accent-red' : 'border-theme-input-border'}`}
      aria-required={required}
      aria-invalid={!!error}
      aria-describedby={describedBy(id, helpText, error)}
    />
    {helpText && (
      <p id={`${id}-help`} className="text-theme-text-muted mt-1 text-xs">
        {helpText}
      </p>
    )}
    {error && (
      <p id={`${id}-error`} className="text-theme-accent-red mt-1 text-xs">
        {error}
      </p>
    )}
  </div>
);

// Select Field Component
const SelectField: React.FC<{
  label: string;
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  required?: boolean | undefined;
  helpText?: string | undefined;
  error?: string | undefined;
}> = ({ label, id, value, onChange, options, required, helpText, error }) => (
  <div>
    <label htmlFor={id} className="text-theme-text-secondary mb-1 block text-sm font-medium">
      {label} {required && <span className="text-theme-accent-red">*</span>}
    </label>
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`form-input px-3 focus:border-transparent ${error ? 'border-theme-accent-red' : 'border-theme-input-border'}`}
      aria-required={required}
      aria-invalid={!!error}
      aria-describedby={describedBy(id, helpText, error)}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
    {helpText && (
      <p id={`${id}-help`} className="text-theme-text-muted mt-1 text-xs">
        {helpText}
      </p>
    )}
    {error && (
      <p id={`${id}-error`} className="text-theme-accent-red mt-1 text-xs">
        {error}
      </p>
    )}
  </div>
);

// Address Form Component
const AddressForm: React.FC<{
  address: AddressData;
  onChange: (address: AddressData, changedField: keyof AddressData) => void;
  idPrefix: string;
  required?: boolean;
  errors?: Record<string, string>;
}> = ({ address, onChange, idPrefix, required, errors = {} }) => {
  const updateField = (field: keyof AddressData, value: string) => {
    onChange({ ...address, [field]: value }, field);
  };

  // Map parent error keys (e.g., "mailingLine1") to field names (e.g., "line1")
  const getFieldError = (field: string) => {
    return errors[`${idPrefix}${field.charAt(0).toUpperCase() + field.slice(1)}`] || errors[field];
  };

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className="md:col-span-2">
        <InputField
          label="Street Address"
          id={`${idPrefix}-line1`}
          value={address.line1}
          onChange={(v) => updateField('line1', v)}
          placeholder="123 Main Street"
          required={required}
          maxLength={255}
          error={getFieldError('line1')}
        />
      </div>
      <div className="md:col-span-2">
        <InputField
          label="Address Line 2"
          id={`${idPrefix}-line2`}
          value={address.line2}
          onChange={(v) => updateField('line2', v)}
          placeholder="Suite, Unit, Building (optional)"
          maxLength={255}
          error={getFieldError('line2')}
        />
      </div>
      <InputField
        label="City"
        id={`${idPrefix}-city`}
        value={address.city}
        onChange={(v) => updateField('city', v)}
        placeholder="City"
        required={required}
        maxLength={100}
        error={getFieldError('city')}
      />
      <SelectField
        label="State"
        id={`${idPrefix}-state`}
        value={address.state}
        onChange={(v) => updateField('state', v)}
        options={[{ value: '', label: 'Select State' }, ...US_STATES]}
        required={required}
        error={getFieldError('state')}
      />
      <InputField
        label="ZIP Code"
        id={`${idPrefix}-zip`}
        value={address.zipCode}
        onChange={(v) => updateField('zipCode', v)}
        placeholder="12345 or 12345-6789"
        required={required}
        maxLength={20}
        error={getFieldError('zipCode')}
      />
      <InputField
        label="Country"
        id={`${idPrefix}-country`}
        value={address.country}
        onChange={(v) => updateField('country', v)}
        placeholder="USA"
        maxLength={100}
        error={getFieldError('country')}
      />
    </div>
  );
};

const OrganizationSetup: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Form state
  const [formData, setFormData] = useState<OrganizationFormData>(initialFormData);
  const [isProcessingFile, setIsProcessingFile] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  // Bumped on every failed Continue. The invalid fields only exist once the
  // sections holding them have expanded, which happens in the render after
  // validation, so focus moves in an effect rather than in the handler.
  const [failedSubmitCount, setFailedSubmitCount] = useState(0);
  const mainRef = useRef<HTMLElement>(null);

  // A toast and a summary list the errors, but a keyboard or screen-reader
  // user left on Continue had to hunt for the field (workflow review W01-15).
  useEffect(() => {
    if (failedSubmitCount === 0) return;
    mainRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [failedSubmitCount]);

  // Warn before leaving with unsaved changes
  const hasUnsavedChanges = useFormChanged(formData, initialFormData);
  useUnsavedChanges({
    hasUnsavedChanges,
    message: 'You have unsaved organization information. Are you sure you want to leave?',
  });

  // Section expansion state
  // Start with more sections expanded to reduce clicks during onboarding
  const [expandedSections, setExpandedSections] = useState({
    basic: true,
    contact: true,
    mailing: true,
    physical: false,
    identifiers: false,
    additional: false,
    logo: true, // Logo is important and small, show by default
  });

  // Zustand store
  const departmentName = useOnboardingStore((state) => state.departmentName);
  const setDepartmentName = useOnboardingStore((state) => state.setDepartmentName);
  const setOrganizationType = useOnboardingStore((state) => state.setOrganizationType);
  const logoData = useOnboardingStore((state) => state.logoData);
  const setLogoData = useOnboardingStore((state) => state.setLogoData);

  // Hooks
  const { initializeSession, hasSession, isLoading: sessionLoading, saveOrganization } = useOnboardingSession();
  const { error, canRetry, clearError } = useApiRequest();
  const [isSaving, setIsSaving] = useState(false);

  // Start a session once on arrival. A failure ends the attempt rather than
  // retrying: `sessionLoading` flips back to false when one fails, and keying a
  // retry on that re-ran this effect in a tight loop — about 75 requests a
  // second, straight into the endpoint's rate limit, after an onboarding reset
  // left the browser holding credentials the server refused. Continue retries
  // on request instead (see handleContinue).
  const sessionAttempted = useRef(false);
  const startSession = useCallback(async () => {
    const started = await initializeSession();
    if (!started) {
      toast.error('Could not start the setup session. Press Continue to try again, or refresh the page.');
    }
    return started;
  }, [initializeSession]);
  useEffect(() => {
    if (hasSession || sessionLoading || sessionAttempted.current) return;
    sessionAttempted.current = true;
    void startSession();
  }, [hasSession, sessionLoading, startSession]);

  // Restore department name from store if available
  useEffect(() => {
    if (departmentName) {
      setFormData((prev) => ({ ...prev, name: departmentName }));
    }
    if (logoData) {
      setFormData((prev) => ({ ...prev, logo: logoData }));
    }
  }, [departmentName, logoData]);

  // Organization creation is intentionally one-time and subsequent records
  // already reference its id. Browser Back used to reopen this form with only
  // the name/logo restored; submitting then failed with "already created" and
  // could not update the record. Keep the user on the first editable step
  // until a dedicated organization-update endpoint exists.
  //
  // The persisted name alone is not proof of creation: it lives in
  // localStorage, which outlives a reset database and (from older frontends)
  // was written before the create request resolved. Redirecting on it alone
  // permanently locked such users out of the only creation form, so confirm
  // with the server — /onboarding/status reports organization_name only once
  // the organization row exists — and drop the stale name when it disagrees.
  useEffect(() => {
    if (!departmentName || !hasSession || sessionLoading) return;
    let cancelled = false;
    void (async () => {
      const response = await apiClient.getStatus();
      if (cancelled) return;
      const status = response.data as { organization_name?: string | null } | undefined;
      if (!status) return; // status unreachable: keep the form usable
      if (status.organization_name) {
        void navigate(nextStepPath('organization'), { replace: true });
      } else {
        setDepartmentName('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [departmentName, hasSession, navigate, sessionLoading, setDepartmentName]);

  const toggleSection = (section: keyof typeof expandedSections) => {
    setExpandedSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  const updateFormData = <K extends keyof OrganizationFormData>(field: K, value: OrganizationFormData[K]) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setValidationErrors((prev) => ({ ...prev, [field]: '' }));
    clearError();
  };

  const updateAddress = (kind: 'mailing' | 'physical', address: AddressData, changedField: keyof AddressData) => {
    updateFormData(kind === 'mailing' ? 'mailingAddress' : 'physicalAddress', address);
    // Address errors are keyed by field ("mailingZipCode"), not by the object
    // that holds them, so updateFormData alone leaves them on screen.
    const errorKey = `${kind}${changedField.charAt(0).toUpperCase()}${changedField.slice(1)}`;
    setValidationErrors((prev) => ({ ...prev, [errorKey]: '' }));
  };

  // Logo handling
  const handleLogoChange = (file: File | null) => {
    if (!file) {
      updateFormData('logo', null);
      setLogoData(null);
      return;
    }

    const validation = isValidImageFile(file);
    if (!validation.valid) {
      toast.error(validation.error || 'Invalid file');
      return;
    }

    if (validation.warning) {
      toast(validation.warning, { icon: '⚠️' });
    }

    setIsProcessingFile(true);
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64 = reader.result as string;
      updateFormData('logo', base64);
      setLogoData(base64);
      setIsProcessingFile(false);
    };
    reader.onerror = () => {
      toast.error('Could not read that image. Try a different file.');
      setIsProcessingFile(false);
    };
    reader.readAsDataURL(file);
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0] || null;
    handleLogoChange(file);
  };

  // Validation
  const validateForm = (): Record<string, string> => {
    const errors: Record<string, string> = {};

    // Required fields
    if (!formData.name.trim()) {
      errors.name = 'Organization name is required';
    } else if (formData.name.trim().length < 2) {
      errors.name = 'Organization name must be at least 2 characters';
    }

    // Mailing address validation
    if (!formData.mailingAddress.line1.trim()) {
      errors.mailingLine1 = 'Street address is required';
    }
    if (!formData.mailingAddress.city.trim()) {
      errors.mailingCity = 'City is required';
    }
    if (!formData.mailingAddress.state) {
      errors.mailingState = 'State is required';
    }
    if (!formData.mailingAddress.zipCode.trim()) {
      errors.mailingZipCode = 'ZIP code is required';
    } else if (!/^(\d{5}(-\d{4})?|[A-Za-z]\d[A-Za-z] ?\d[A-Za-z]\d)$/.test(formData.mailingAddress.zipCode.trim())) {
      errors.mailingZipCode = 'Enter a valid ZIP code (e.g., 12345 or 12345-6789)';
    }

    // Physical address validation (if different)
    if (!formData.physicalAddressSame) {
      if (!formData.physicalAddress.line1.trim()) {
        errors.physicalLine1 = 'Street address is required';
      }
      if (!formData.physicalAddress.city.trim()) {
        errors.physicalCity = 'City is required';
      }
      if (!formData.physicalAddress.state) {
        errors.physicalState = 'State is required';
      }
      if (!formData.physicalAddress.zipCode.trim()) {
        errors.physicalZipCode = 'ZIP code is required';
      } else if (!/^(\d{5}(-\d{4})?|[A-Za-z]\d[A-Za-z] ?\d[A-Za-z]\d)$/.test(formData.physicalAddress.zipCode.trim())) {
        errors.physicalZipCode = 'Enter a valid ZIP code (e.g., 12345 or 12345-6789)';
      }
    }

    // Email validation (optional but must be valid if provided)
    if (formData.email && !/^[^@]+@[^@]+\.[^@]+$/.test(formData.email)) {
      errors.email = 'Enter a valid email address';
    }

    // Website validation (optional but must be valid if provided)
    if (formData.website && formData.website.trim()) {
      const website = formData.website.trim();
      if (!isWebsiteAddress(website)) {
        errors.website = 'Enter a valid website address, like www.department.org';
      }
    }

    // Phone validation (optional but must be valid if provided)
    if (formData.phone) {
      const cleaned = formData.phone.replace(/[\s\-.()]/g, '');
      if (!/^\+?[\d]{10,15}$/.test(cleaned)) {
        errors.phone = 'Enter a phone number with 10 to 15 digits';
      }
    }

    // Identifier validation based on type
    if (formData.identifierType === 'fdid' && !formData.fdid.trim()) {
      errors.fdid = 'Enter your FDID, or choose a different identifier';
    }
    if (formData.identifierType === 'state_id' && !formData.stateId.trim()) {
      errors.stateId = 'Enter your State ID, or choose a different identifier';
    }

    // Keep this aligned with OrganizationSetupCreate on the API. Without
    // client-side validation, values such as "9999" make it all the way to
    // the server and turn an otherwise valid first step into a generic 422.
    if (formData.foundedYear.trim()) {
      const foundedYear = Number(formData.foundedYear);
      if (!/^\d{4}$/.test(formData.foundedYear) || foundedYear < 1600 || foundedYear > 2100) {
        errors.foundedYear = 'Year founded must be between 1600 and 2100';
      }
    }

    setValidationErrors(errors);

    // Expand sections with errors
    if (errors.name) {
      setExpandedSections((prev) => ({ ...prev, basic: true }));
    }
    if (errors.email || errors.phone || errors.website) {
      setExpandedSections((prev) => ({ ...prev, contact: true }));
    }
    if (errors.mailingLine1 || errors.mailingCity || errors.mailingState || errors.mailingZipCode) {
      setExpandedSections((prev) => ({ ...prev, mailing: true }));
    }
    if (errors.physicalLine1 || errors.physicalCity || errors.physicalState || errors.physicalZipCode) {
      setExpandedSections((prev) => ({ ...prev, physical: true }));
    }
    if (errors.fdid || errors.stateId) {
      setExpandedSections((prev) => ({ ...prev, identifiers: true }));
    }
    if (errors.foundedYear) {
      setExpandedSections((prev) => ({ ...prev, additional: true }));
    }

    return errors;
  };

  const handleContinue = async () => {
    // Mark that user has attempted to submit
    setHasAttemptedSubmit(true);

    // Ensure session is initialized before submitting
    if (sessionLoading) {
      toast.error('Setup is still starting. Wait a moment, then press Continue.');
      return;
    }
    if (!hasSession && !(await startSession())) {
      return;
    }

    const errors = validateForm();
    if (Object.keys(errors).length > 0) {
      // Format validation errors into a readable list
      const errorMessages = Object.values(errors);
      const errorCount = errorMessages.length;

      if (errorCount === 1) {
        toast.error(errorMessages[0] || 'Validation error');
      } else {
        // Show summary with count, filtering out any empty entries
        const nonEmptyMessages = errorMessages.filter((msg) => msg?.trim());
        toast.error(
          nonEmptyMessages.length > 0
            ? `Fix ${nonEmptyMessages.length} error${nonEmptyMessages.length === 1 ? '' : 's'}:\n• ${nonEmptyMessages.join('\n• ')}`
            : 'Fix the highlighted fields and try again.'
        );
      }
      setFailedSubmitCount((count) => count + 1);
      return;
    }

    setIsSaving(true);

    try {
      // Prepare API payload
      // Use || undefined (not ??) so empty strings become undefined and are omitted from JSON,
      // preventing Pydantic validation errors on optional fields (e.g., phone regex rejects "")
      const payload = {
        name: formData.name.trim(),
        organization_type: formData.organizationType,
        timezone: formData.timezone,
        phone: formData.phone?.trim() || undefined,
        fax: formData.fax?.trim() || undefined,
        email: formData.email?.trim() || undefined,
        website: formData.website?.trim() || undefined,
        mailing_address: {
          line1: formData.mailingAddress.line1.trim(),
          line2: formData.mailingAddress.line2?.trim() || undefined,
          city: formData.mailingAddress.city.trim(),
          state: formData.mailingAddress.state,
          zip_code: formData.mailingAddress.zipCode.trim(),
          country: formData.mailingAddress.country || 'USA',
        },
        physical_address_same: formData.physicalAddressSame,
        physical_address: formData.physicalAddressSame
          ? undefined
          : {
              line1: formData.physicalAddress.line1.trim(),
              line2: formData.physicalAddress.line2?.trim() || undefined,
              city: formData.physicalAddress.city.trim(),
              state: formData.physicalAddress.state,
              zip_code: formData.physicalAddress.zipCode.trim(),
              country: formData.physicalAddress.country || 'USA',
            },
        identifier_type: formData.identifierType,
        // Only submit the identifier matching the current selection. A user
        // may enter an FDID and then switch to State ID; sending both leaves
        // contradictory organization data even though only one field is
        // visible in the form.
        fdid: formData.identifierType === 'fdid' ? formData.fdid.trim() || undefined : undefined,
        state_id: formData.identifierType === 'state_id' ? formData.stateId.trim() || undefined : undefined,
        department_id:
          formData.identifierType === 'department_id' ? formData.departmentId.trim() || undefined : undefined,
        county: formData.county?.trim() || undefined,
        founded_year: formData.foundedYear ? parseInt(formData.foundedYear, 10) : undefined,
        logo: formData.logo || undefined,
        membership_id: membershipIdPayload({
          enabled: formData.memberNumbersEnabled,
          prefix: formData.memberNumberPrefix,
          start: formData.memberNumberStart,
        }),
      };

      // Save to API
      await saveOrganization(payload);

      // Only publish the organization name after the server has successfully
      // created it. Publishing before the request made downstream route guards
      // treat a failed submission as a completed organization step.
      // Stored trimmed, exactly as it was sent: the navigation step resends
      // this value to the server, which measures it after stripping.
      setDepartmentName(payload.name);
      // Published on the same terms and for the same reason as the name: the
      // position step several screens later must offer the ranks and positions
      // this agency actually has, and a failed submission must not leave that
      // choice recorded.
      setOrganizationType(formData.organizationType);

      toast.success('Organization created');

      // Navigate to next step (navigation choice)
      void navigate(nextStepPath('organization'));
    } catch (err: unknown) {
      console.error('Failed to save organization:', err);
      // Show the actual error message from the backend (includes validation details)
      const errorMessage = getErrorMessage(err, 'Could not save the organization. Try again.');
      toast.error(errorMessage);
    } finally {
      setIsSaving(false);
    }
  };

  // Check if sections are complete
  const isSectionComplete = {
    basic: formData.name.trim().length >= 2,
    mailing: Boolean(
      formData.mailingAddress.line1.trim() &&
      formData.mailingAddress.city.trim() &&
      formData.mailingAddress.state &&
      formData.mailingAddress.zipCode.trim()
    ),
  };

  return (
    <div className="from-theme-bg-from via-theme-bg-via to-theme-bg-to safe-pt-8 relative min-h-screen bg-linear-to-br px-4 pb-8">
      <ThemeToggle className="absolute top-[calc(1rem+env(safe-area-inset-top))] right-4" />
      {/* A real `main`, carrying the id the skip link in index.html points
          at. Onboarding renders outside AppLayout, so nothing else on the page
          provides one: the skip link resolved to nothing, and every element on
          the screen sat outside a landmark. That is Bypass Blocks (2.4.1) on
          the one flow a chief walks through before the application has any
          other navigation at all. */}
      <main ref={mainRef} id="main-content" tabIndex={-1} className="mx-auto max-w-3xl">
        {/* Back Button */}
        <div className="mb-4">
          <BackButton to="/" label="Back to Welcome" />
        </div>

        {/* Header */}
        <div className="mb-8 text-center">
          <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-red-800">
            <Building2 aria-hidden="true" className="h-8 w-8 text-white" />
          </div>
          <div className="mb-3 flex items-center justify-center space-x-3">
            <h1 className="text-theme-text-primary text-3xl font-bold md:text-4xl">Organization Setup</h1>
            <HelpLink
              topic="organization-setup"
              variant="icon"
              tooltip="Fill in your organization's information. Required fields are marked with *. You can update this later in Settings."
              tooltipPosition="bottom"
            />
          </div>
          <p className="text-theme-text-secondary text-lg">
            Let's set up your fire department or emergency services organization
          </p>
        </div>

        {/* Form Card */}
        <div className="card space-y-4 p-6">
          {/* Basic Information */}
          <div className="border-theme-surface-border overflow-hidden rounded-lg border">
            <SectionHeader
              title="Basic Information"
              icon={<Building2 aria-hidden="true" className="h-5 w-5" />}
              expanded={expandedSections.basic}
              onToggle={() => toggleSection('basic')}
              required
              isComplete={isSectionComplete.basic}
            />
            {expandedSections.basic && (
              <div className="bg-theme-surface-secondary space-y-4 p-4">
                <InputField
                  label="Organization Name"
                  id="org-name"
                  value={formData.name}
                  onChange={(v) => updateFormData('name', v)}
                  placeholder="e.g., Springfield Volunteer Fire Department"
                  required
                  maxLength={255}
                  error={validationErrors.name}
                />

                <SelectField
                  label="Organization Type"
                  id="org-type"
                  value={formData.organizationType}
                  onChange={(v) => updateFormData('organizationType', v as OrganizationType)}
                  options={[
                    { value: 'fire_department', label: 'Fire Department' },
                    { value: 'ems_only', label: 'EMS Only' },
                    { value: 'fire_ems_combined', label: 'Fire/EMS Combined' },
                  ]}
                  required
                />

                <SelectField
                  label="Timezone"
                  id="org-timezone"
                  value={formData.timezone}
                  onChange={(v) => updateFormData('timezone', v)}
                  options={US_TIMEZONES}
                  required
                />
              </div>
            )}
          </div>

          {/* Contact Information */}
          <div className="border-theme-surface-border overflow-hidden rounded-lg border">
            <SectionHeader
              title="Contact Information"
              icon={<Phone aria-hidden="true" className="h-5 w-5" />}
              expanded={expandedSections.contact}
              onToggle={() => toggleSection('contact')}
            />
            {expandedSections.contact && (
              <div className="bg-theme-surface-secondary space-y-4 p-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <InputField
                    label="Phone Number"
                    id="org-phone"
                    value={formData.phone}
                    onChange={(v) => updateFormData('phone', v)}
                    placeholder="(555) 123-4567"
                    type="tel"
                    maxLength={20}
                    error={validationErrors.phone}
                  />
                  <InputField
                    label="Fax Number"
                    id="org-fax"
                    value={formData.fax}
                    onChange={(v) => updateFormData('fax', v)}
                    placeholder="(555) 123-4568"
                    type="tel"
                    maxLength={20}
                  />
                </div>
                <InputField
                  label="Email Address"
                  id="org-email"
                  value={formData.email}
                  onChange={(v) => updateFormData('email', v)}
                  placeholder="contact@department.org"
                  type="email"
                  maxLength={255}
                  error={validationErrors.email}
                />
                <InputField
                  label="Website"
                  id="org-website"
                  value={formData.website}
                  onChange={(v) => updateFormData('website', v)}
                  onBlur={() => {
                    const website = formData.website.trim();
                    if (website && !hasHttpScheme(website)) {
                      updateFormData('website', `https://${website}`);
                    }
                  }}
                  placeholder="https://www.department.org"
                  type="url"
                  maxLength={255}
                  helpText="https:// is added if you leave it off"
                  error={validationErrors.website}
                />
              </div>
            )}
          </div>

          {/* Mailing Address */}
          <div className="border-theme-surface-border overflow-hidden rounded-lg border">
            <SectionHeader
              title="Mailing Address"
              icon={<Mail aria-hidden="true" className="h-5 w-5" />}
              expanded={expandedSections.mailing}
              onToggle={() => toggleSection('mailing')}
              required
              isComplete={isSectionComplete.mailing}
            />
            {expandedSections.mailing && (
              <div className="bg-theme-surface-secondary space-y-4 p-4">
                {/* Info banner explaining why mailing address is required */}
                <div className="bg-theme-alert-info-bg border-theme-alert-info-border rounded-lg border p-3">
                  <div className="flex items-start space-x-2">
                    <AlertCircle aria-hidden="true" className="text-theme-alert-info-icon mt-0.5 h-4 w-4 shrink-0" />
                    <p className="text-theme-alert-info-text text-sm">
                      <strong>Why is this required?</strong> It is used for official correspondence, certificates and
                      legal documents. If your station is at a different address (for example, you use a PO Box for
                      mail), add it under Physical Address below.
                    </p>
                  </div>
                </div>
                <AddressForm
                  address={formData.mailingAddress}
                  onChange={(addr, field) => updateAddress('mailing', addr, field)}
                  idPrefix="mailing"
                  required
                  errors={validationErrors}
                />
              </div>
            )}
          </div>

          {/* Physical Address */}
          <div className="border-theme-surface-border overflow-hidden rounded-lg border">
            <SectionHeader
              title="Physical Address"
              icon={<MapPin aria-hidden="true" className="h-5 w-5" />}
              expanded={expandedSections.physical}
              onToggle={() => toggleSection('physical')}
            />
            {expandedSections.physical && (
              <div className="bg-theme-surface-secondary space-y-4 p-4">
                <label className="flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={formData.physicalAddressSame}
                    onChange={(e) => updateFormData('physicalAddressSame', e.target.checked)}
                    className="border-theme-surface-border bg-theme-surface-secondary text-theme-accent-red focus:ring-theme-focus-ring h-5 w-5 rounded-sm focus:ring-offset-0"
                  />
                  <span className="text-theme-text-secondary">Same as mailing address</span>
                </label>

                {!formData.physicalAddressSame && (
                  <AddressForm
                    address={formData.physicalAddress}
                    onChange={(addr, field) => updateAddress('physical', addr, field)}
                    idPrefix="physical"
                    required
                    errors={validationErrors}
                  />
                )}
              </div>
            )}
          </div>

          {/* Department Identifiers */}
          <div className="border-theme-surface-border overflow-hidden rounded-lg border">
            <SectionHeader
              title="Department Identifiers"
              icon={<FileText aria-hidden="true" className="h-5 w-5" />}
              expanded={expandedSections.identifiers}
              onToggle={() => toggleSection('identifiers')}
            />
            {expandedSections.identifiers && (
              <div className="bg-theme-surface-secondary space-y-4 p-4">
                <p className="text-theme-text-muted mb-4 text-sm">
                  Select the primary identifier your department uses for official reporting.
                </p>

                <div className="space-y-3">
                  {/* Identifier Type Selection */}
                  <fieldset className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <legend className="sr-only">Identifier type</legend>
                    {[
                      {
                        value: 'fdid',
                        label: 'FDID',
                        description: 'Fire Department ID (NFIRS)',
                      },
                      {
                        value: 'state_id',
                        label: 'State ID',
                        description: 'State license/certification number',
                      },
                      {
                        value: 'department_id',
                        label: 'Department ID',
                        description: 'Internal department ID only',
                      },
                    ].map((option) => (
                      <label
                        key={option.value}
                        className={`flex cursor-pointer flex-col rounded-lg border p-4 transition-all ${
                          formData.identifierType === option.value
                            ? 'border-theme-accent-red bg-theme-accent-orange-muted'
                            : 'border-theme-surface-border hover:border-theme-surface-hover'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="identifierType"
                            value={option.value}
                            checked={formData.identifierType === option.value}
                            onChange={(e) => updateFormData('identifierType', e.target.value as IdentifierType)}
                            className="text-theme-accent-red focus:ring-theme-focus-ring"
                          />
                          <span className="text-theme-text-primary font-medium">{option.label}</span>
                        </div>
                        <span className="text-theme-text-muted mt-1 ml-6 text-xs">{option.description}</span>
                      </label>
                    ))}
                  </fieldset>

                  {/* Show input based on selection */}
                  {formData.identifierType === 'fdid' && (
                    <InputField
                      label="Fire Department ID (FDID)"
                      id="fdid"
                      value={formData.fdid}
                      onChange={(v) => updateFormData('fdid', v)}
                      placeholder="e.g., 12345"
                      required
                      maxLength={50}
                      helpText="Your NFIRS Fire Department ID"
                      error={validationErrors.fdid}
                    />
                  )}

                  {formData.identifierType === 'state_id' && (
                    <InputField
                      label="State ID"
                      id="state-id"
                      value={formData.stateId}
                      onChange={(v) => updateFormData('stateId', v)}
                      placeholder="State license/certification number"
                      required
                      maxLength={50}
                      helpText="Your state license or certification number"
                      error={validationErrors.stateId}
                    />
                  )}

                  {formData.identifierType === 'department_id' && (
                    <InputField
                      label="Department ID"
                      id="dept-id"
                      value={formData.departmentId}
                      onChange={(v) => updateFormData('departmentId', v)}
                      placeholder="Internal department identifier (optional)"
                      maxLength={50}
                      helpText="Your internal department ID (if applicable)"
                    />
                  )}

                  {/* Member numbers.
                      Asked here rather than on a members screen because the
                      counter only numbers members created after it is switched
                      on: your account is created a few steps from now, and the
                      IT team's after that. */}
                  <div className="border-theme-surface-border space-y-3 border-t pt-4">
                    <label className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        className="form-checkbox mt-0.5"
                        checked={formData.memberNumbersEnabled}
                        onChange={(e) => updateFormData('memberNumbersEnabled', e.target.checked)}
                      />
                      <span>
                        <span className="text-theme-text-primary block text-sm font-medium">
                          Our members have member numbers
                        </span>
                        <span className="text-theme-text-muted block text-sm">
                          A badge or roster number printed on a member&apos;s profile. Leave this off if your department
                          identifies members by name — you can turn it on later under Members → Settings → Membership
                          IDs, but members added before then will not have one.
                        </span>
                      </span>
                    </label>

                    {formData.memberNumbersEnabled && (
                      <div className="grid grid-cols-1 gap-4 pl-7 sm:grid-cols-2">
                        <InputField
                          label="Prefix"
                          id="member-number-prefix"
                          value={formData.memberNumberPrefix}
                          onChange={(v) => updateFormData('memberNumberPrefix', v)}
                          placeholder="e.g., FD-"
                          maxLength={10}
                          helpText="Printed before the number. Leave blank for digits only."
                        />
                        <InputField
                          label="Start numbering at"
                          id="member-number-start"
                          type="number"
                          value={formData.memberNumberStart}
                          onChange={(v) => updateFormData('memberNumberStart', v)}
                          placeholder="1"
                          helpText="The number your account will be given. Numbers are padded to four digits."
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* County & Year Founded */}
          <div className="border-theme-surface-border overflow-hidden rounded-lg border">
            <SectionHeader
              title="Additional Information"
              icon={<MapPin aria-hidden="true" className="h-5 w-5" />}
              expanded={expandedSections.additional}
              onToggle={() => toggleSection('additional')}
            />
            {expandedSections.additional && (
              <div className="bg-theme-surface-secondary p-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <InputField
                    label="County / Jurisdiction"
                    id="county"
                    value={formData.county}
                    onChange={(v) => updateFormData('county', v)}
                    placeholder="e.g., Fairfax County"
                    maxLength={100}
                    helpText="County or jurisdiction your organization serves"
                  />
                  <InputField
                    label="Year Founded"
                    id="founded-year"
                    value={formData.foundedYear}
                    onChange={(v) => updateFormData('foundedYear', v)}
                    placeholder="e.g., 1952"
                    maxLength={4}
                    helpText="Year your organization was established"
                    error={validationErrors.foundedYear}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Logo Upload */}
          <div className="border-theme-surface-border overflow-hidden rounded-lg border">
            <SectionHeader
              title="Organization Logo"
              icon={<ImageIcon aria-hidden="true" className="h-5 w-5" />}
              expanded={expandedSections.logo}
              onToggle={() => toggleSection('logo')}
            />
            {expandedSections.logo && (
              <div className="bg-theme-surface-secondary p-4">
                <div className="relative">
                  <LoadingOverlay isVisible={isProcessingFile} message="Processing image..." />

                  {!formData.logo ? (
                    <div
                      onDragEnter={handleDrag}
                      onDragLeave={handleDrag}
                      onDragOver={handleDrag}
                      onDrop={handleDrop}
                      className={`cursor-pointer rounded-lg border-2 border-dashed p-8 text-center transition-all ${
                        dragActive
                          ? 'border-theme-accent-red bg-theme-accent-orange-muted'
                          : 'border-theme-surface-border hover:border-theme-accent-red hover:bg-theme-surface-hover'
                      }`}
                      onClick={() => fileInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          fileInputRef.current?.click();
                        }
                      }}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        onChange={(e) => handleLogoChange(e.target.files?.[0] || null)}
                        accept="image/png,image/jpeg,image/jpg"
                        className="hidden"
                        aria-label="Logo file"
                      />
                      <div className="flex flex-col items-center space-y-3">
                        <div className="bg-theme-surface flex h-16 w-16 items-center justify-center rounded-full">
                          <Upload aria-hidden="true" className="text-theme-text-muted h-8 w-8" />
                        </div>
                        <div>
                          <p className="text-theme-text-primary mb-1 font-medium">
                            Drop your logo here, or click to browse
                          </p>
                          <p className="text-theme-text-muted text-sm">PNG or JPG (max 5MB)</p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="border-theme-surface-border bg-theme-surface-secondary rounded-lg border-2 p-6">
                      <div className="flex items-start space-x-4">
                        <div className="bg-theme-surface flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg">
                          <img
                            src={formData.logo}
                            alt="Organization logo preview"
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between">
                            <div>
                              <p className="text-theme-text-primary font-medium">Logo uploaded</p>
                              <p className="text-theme-text-muted mt-1 text-sm">Click to change or drag a new image</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                updateFormData('logo', null);
                                setLogoData(null);
                                if (fileInputRef.current) {
                                  fileInputRef.current.value = '';
                                }
                              }}
                              className="hover:bg-theme-accent-orange-muted ml-4 shrink-0 rounded-lg p-2 transition-colors"
                              aria-label="Remove logo"
                            >
                              <X aria-hidden="true" className="text-theme-accent-red h-5 w-5" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="text-theme-accent-red hover:text-theme-accent-red mt-3 text-sm font-medium transition-colors"
                          >
                            Change logo
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                <p className="text-theme-text-muted mt-2 flex items-start text-xs">
                  <ImageIcon aria-hidden="true" className="mt-0.5 mr-1 h-4 w-4 shrink-0" />
                  <span>
                    Your logo will be displayed in the header and on reports. You can change it later in settings.
                  </span>
                </p>
              </div>
            )}
          </div>

          {/* Error Alert */}
          {error && <ErrorAlert message={error} canRetry={canRetry} onRetry={handleContinue} onDismiss={clearError} />}

          {/* Validation Errors Summary - Only show after first submit attempt */}
          {hasAttemptedSubmit && Object.keys(validationErrors).length > 0 && (
            <div className="border-theme-accent-red/50 rounded-lg border bg-red-900/30 p-4">
              <div className="flex items-start gap-3">
                <AlertCircle aria-hidden="true" className="text-theme-accent-red mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="text-theme-accent-red font-medium">Fix these errors to continue:</p>
                  <ul className="text-theme-accent-red mt-2 list-inside list-disc text-sm">
                    {Object.entries(validationErrors).map(([key, msg]) => (
                      <li key={key}>{msg}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* Continue Button. In the flow at every width, as it always was on a
              desktop: pinned to the bottom of a phone screen it sat over the
              form's own labels, which is text no one could read until they
              scrolled past it. */}
          <div className="pt-4">
            <button
              onClick={() => {
                void handleContinue();
              }}
              disabled={isSaving}
              className={`w-full rounded-lg px-6 py-4 text-lg font-semibold transition-all duration-300 ${
                !isSaving
                  ? 'transform bg-linear-to-r from-red-700 to-orange-700 text-white shadow-lg hover:scale-[1.02] hover:from-red-800 hover:to-orange-800 hover:shadow-xl'
                  : 'bg-theme-surface text-theme-text-muted cursor-not-allowed'
              }`}
              aria-label="Continue to next step"
            >
              {isSaving ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  Creating Organization...
                </span>
              ) : (
                <span className="flex items-center justify-center gap-2">
                  Continue
                  <Check aria-hidden="true" className="h-5 w-5" />
                </span>
              )}
            </button>
          </div>

          {/* Progress Indicator */}
          <ProgressIndicator step="organization" className="border-theme-nav-border border-t pt-4" />
        </div>

        {/* Help Text */}
        <div className="mt-6 text-center">
          <p className="text-theme-text-muted text-sm">
            Need help?{' '}
            <a
              href="https://github.com/thegspiro/the-logbook/wiki/Onboarding"
              className="touch-target-phone text-theme-accent-red hover:text-theme-accent-red underline"
              target="_blank"
              rel="noopener noreferrer"
            >
              View Documentation
            </a>
          </p>
        </div>
      </main>
    </div>
  );
};

export default OrganizationSetup;
