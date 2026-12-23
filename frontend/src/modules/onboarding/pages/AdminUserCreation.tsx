import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { Shield, Eye, EyeOff, CheckCircle, XCircle, Info, Mail } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  OnboardingHeader,
  ResetProgressButton,
  ErrorAlert,
  AutoSaveNotification,
  ProgressIndicator,
} from '../components';
import { useApiRequest } from '../hooks';
import { useOnboardingStore } from '../store';
import { apiClient } from '../services/api-client';
import { isValidEmail } from '../utils/validation';
import { hasKeyboardPattern, hasRepeatedCharacters, hasSequentialCharacters } from '../../../utils/passwordValidation';
import { nextStepName, nextStepPath } from '../config/steps';

const SystemOwnerCreation: React.FC = () => {
  const navigate = useNavigate();
  const departmentName = useOnboardingStore((state) => state.departmentName);
  const logoPreview = useOnboardingStore((state) => state.logoData);
  const lastSaved = useOnboardingStore((state) => state.lastSaved);
  const { execute, isLoading: isSaving, error, canRetry, clearError } = useApiRequest();

  // Form fields
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    firstName: '',
    lastName: '',
    membershipNumber: '',
    password: '',
    confirmPassword: '',
  });

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!departmentName) {
      void navigate('/onboarding/start');
      return;
    }
  }, [navigate, departmentName]);

  // The account is created once; the server refuses a second one. Without
  // this, Back from Modules reopened an empty form whose only button could
  // not succeed, and whose own Back bounced off Organization Setup (which is
  // one-time for the same reason) — a dead end with no way forward. Move on
  // when the server says the account exists, as Organization Setup does.
  useEffect(() => {
    if (!departmentName) return;
    let cancelled = false;
    void (async () => {
      const response = await apiClient.getStatus();
      if (cancelled) return;
      const completed = response.data?.steps_completed as Record<string, { completed?: boolean }> | undefined;
      if (completed?.admin_user?.completed) {
        void navigate(nextStepPath('system_owner'), { replace: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [departmentName, navigate]);

  // Password strength checker. The last two are rules the server enforces
  // too; listing them here means a password that breaks one is caught before
  // submitting, rather than refused afterwards with both fields cleared. They
  // only read as met once something has been typed.
  const checkPasswordStrength = (password: string) => {
    const checks = {
      length: password.length >= 12,
      uppercase: /[A-Z]/.test(password),
      lowercase: /[a-z]/.test(password),
      number: /[0-9]/.test(password),
      special: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password),
      noSequence: password.length > 0 && !hasSequentialCharacters(password) && !hasKeyboardPattern(password),
      noRepeat: password.length > 0 && !hasRepeatedCharacters(password),
    };

    const allPassed = Object.values(checks).every(Boolean);
    return { checks, allPassed };
  };

  const passwordStrength = checkPasswordStrength(formData.password);

  // Form validation
  const validateField = (name: string, value: string): string => {
    switch (name) {
      case 'username':
        if (!value.trim()) return 'Username is required';
        if (value.length < 3) return 'Username must be at least 3 characters';
        if (!/^[a-zA-Z0-9_-]+$/.test(value))
          return 'Username can only contain letters, numbers, hyphens, and underscores';
        return '';

      case 'email':
        if (!value.trim()) return 'Email is required';
        if (!isValidEmail(value)) return 'Enter a valid email address';
        return '';

      case 'firstName':
        if (!value.trim()) return 'First name is required';
        return '';

      case 'lastName':
        if (!value.trim()) return 'Last name is required';
        return '';

      case 'password':
        if (!value) return 'Password is required';
        if (value.length < 12) return 'Password must be at least 12 characters';
        if (!passwordStrength.checks.uppercase) return 'Password must contain at least one uppercase letter';
        if (!passwordStrength.checks.lowercase) return 'Password must contain at least one lowercase letter';
        if (!passwordStrength.checks.number) return 'Password must contain at least one number';
        if (!passwordStrength.checks.special) return 'Password must contain at least one special character';
        if (!passwordStrength.checks.noSequence) return "Password cannot contain a run like '123', 'abc' or 'qwerty'";
        if (!passwordStrength.checks.noRepeat) return 'Password cannot repeat a character three times in a row';
        return '';

      case 'confirmPassword':
        if (!value) return 'Confirm your password';
        if (value !== formData.password) return 'Passwords do not match';
        return '';

      default:
        return '';
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => {
      const newData = { ...prev, [name]: value };

      // Also revalidate confirm password if password changes
      if (name === 'password' && touched.confirmPassword) {
        // Validate confirmPassword against the NEW password value
        const confirmError = newData.confirmPassword !== value ? 'Passwords do not match' : '';
        setErrors((prevErrors) => ({ ...prevErrors, confirmPassword: confirmError }));
      }

      return newData;
    });

    // Validate on change if field was touched
    if (touched[name]) {
      const error = validateField(name, value);
      setErrors((prev) => ({ ...prev, [name]: error }));
    }
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setTouched((prev) => ({ ...prev, [name]: true }));
    const error = validateField(name, value);
    setErrors((prev) => ({ ...prev, [name]: error }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validate all fields
    const newErrors: Record<string, string> = {};
    Object.keys(formData).forEach((key) => {
      const error = validateField(key, formData[key as keyof typeof formData]);
      if (error) newErrors[key] = error;
    });

    // Mark all fields as touched
    const allTouched: Record<string, boolean> = {};
    Object.keys(formData).forEach((key) => {
      allTouched[key] = true;
    });
    setTouched(allTouched);

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setErrors({});
    clearError();

    const { data: _data, error: apiError } = await execute(
      async () => {
        // SECURITY CRITICAL: Send password to server (NEVER sessionStorage!)
        // Password will be hashed with Argon2id server-side
        const response = await apiClient.createSystemOwner({
          username: formData.username,
          email: formData.email,
          password: formData.password,
          password_confirm: formData.confirmPassword,
          // The server stores these as received. A number of only spaces would
          // count as given and take the place of the department's next number.
          first_name: formData.firstName.trim(),
          last_name: formData.lastName.trim(),
          membership_number: formData.membershipNumber.trim() || undefined,
        });

        if (response.error) {
          // Parse error to provide field-specific context
          let errorMessage = response.error;

          // Add helpful context for common errors
          if (errorMessage.toLowerCase().includes('username') && errorMessage.toLowerCase().includes('exists')) {
            errorMessage += ` Try adding numbers or your organization name (e.g., ${formData.username}2, ${formData.username}_fcvfd)`;
          } else if (errorMessage.toLowerCase().includes('email') && errorMessage.toLowerCase().includes('exists')) {
            errorMessage += ' Use a different email address or reset password if this is your account.';
          } else if (errorMessage.toLowerCase().includes('password')) {
            errorMessage += ' Check the password requirements above.';
          }

          throw new Error(errorMessage);
        }

        toast.success('System Owner account created');

        // Save system owner info to the onboarding store so the
        // IT Team step can auto-populate the primary contact.
        // Must happen before clearing form data.
        useOnboardingStore.getState().setSystemOwnerInfo({
          firstName: formData.firstName.trim(),
          lastName: formData.lastName.trim(),
          email: formData.email,
        });

        // SECURITY: Clear password from memory immediately (apiClient already does this)
        setFormData({
          username: '',
          email: '',
          firstName: '',
          lastName: '',
          membershipNumber: '',
          password: '',
          confirmPassword: '',
        });

        // Load user into auth store so the session persists through
        // the remaining onboarding steps. This is non-fatal: the auth
        // cookies are already set by the backend response, and loadUser
        // can be retried on the next page load. We must not let a
        // transient /auth/me failure block onboarding navigation.
        try {
          const { useAuthStore } = await import('../../../stores/authStore');
          await useAuthStore.getState().loadUser();
        } catch {
          // Non-fatal — cookies are set, auth will resolve on next load
        }

        // On to the next step — Modules, since the reorder.
        void navigate(nextStepPath('system_owner'));

        return response;
      },
      {
        step: 'System Owner Creation',
        action: 'Create system owner account',
        userContext: `Username: ${formData.username}, Email: ${formData.email}`,
      }
    );

    if (apiError) {
      // SECURITY: Clear passwords on error
      setFormData((prev) => ({
        ...prev,
        password: '',
        confirmPassword: '',
      }));
    }
  };

  const currentYear = new Date().getFullYear();
  const requiredFields = ['username', 'email', 'firstName', 'lastName', 'password', 'confirmPassword'] as const;
  const isFormValid =
    requiredFields.every((key) => formData[key].trim() !== '') &&
    Object.values(errors).every((error) => error === '') &&
    passwordStrength.allPassed;

  return (
    <div className="from-theme-bg-from via-theme-bg-via to-theme-bg-to safe-top flex min-h-screen flex-col bg-linear-to-br">
      <OnboardingHeader
        departmentName={departmentName}
        logoPreview={logoPreview}
        icon={<Mail aria-hidden="true" className="h-6 w-6 text-white" />}
      />

      {/* Main Content */}
      <main id="main-content" tabIndex={-1} className="flex flex-1 items-center justify-center p-4 py-8">
        <div className="w-full max-w-2xl">
          {/* Navigation Buttons */}
          <div className="mb-6 flex items-center justify-between">
            {/* The step before this one is created once and moves straight on
                when revisited, so a Back button here only bounced back to this
                page. Say where those details can be changed instead. */}
            <p className="text-theme-text-muted max-w-md text-xs">
              Organization details are already saved. You can update them from Settings after setup.
            </p>
            <ResetProgressButton />
          </div>

          {/* Page Header */}
          <div className="mb-8 text-center">
            <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-purple-600">
              <Shield aria-hidden="true" className="h-8 w-8 text-white" />
            </div>
            <h2 className="text-theme-text-primary mb-3 text-4xl font-bold md:text-5xl">Create System Owner Account</h2>
            <p className="text-theme-text-secondary mb-2 text-xl">This is your administrator account</p>
            <p className="text-theme-text-muted text-sm">It has full access to every setting in The Logbook</p>
          </div>

          {/* System Owner Clarification */}
          <div className="alert-purple mb-6">
            <div className="flex items-start space-x-3">
              <Info className="text-theme-alert-purple-icon mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="text-theme-alert-purple-title mb-1 text-sm font-medium">System Owner / IT Manager</p>
                <p className="text-theme-alert-purple-text mb-2 text-sm">
                  The <strong>System Owner</strong> runs the technical side of The Logbook. It is separate from the
                  offices members hold in your department.
                </p>
                <ul className="text-theme-alert-purple-text ml-2 list-inside list-disc space-y-1 text-sm">
                  <li>
                    <strong>System Owner (IT Manager):</strong> full access to every setting — the account you are
                    creating now
                  </li>
                  <li>
                    <strong>Organizational Positions:</strong> President, Secretary and other positions are set up on
                    the Ranks &amp; Positions step and managed later in the Members module
                  </li>
                </ul>
              </div>
            </div>
          </div>

          {/* Security Notice */}
          <div className="alert-info mb-6">
            <div className="flex items-start space-x-3">
              <Info className="text-theme-alert-info-icon mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="text-theme-alert-info-title mb-1 text-sm font-medium">Security Requirements</p>
                <p className="text-theme-alert-info-text text-sm">
                  Your password is hashed with Argon2id and never stored as plain text. It must meet every requirement
                  below.
                </p>
              </div>
            </div>
          </div>

          {/* Form */}
          <form
            onSubmit={(e) => {
              void handleSubmit(e);
            }}
            className="space-y-6"
          >
            {/* Personal Information */}
            <div className="card p-6">
              <h3 className="text-theme-text-primary mb-4 text-xl font-bold">System Owner Information</h3>
              <div className="grid gap-4 md:grid-cols-2">
                {/* First Name */}
                <div>
                  <label htmlFor="firstName" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                    First Name <span className="text-theme-accent-red">*</span>
                  </label>
                  <input
                    type="text"
                    id="firstName"
                    name="firstName"
                    maxLength={100}
                    value={formData.firstName}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    className={`form-input placeholder-theme-text-muted py-3 transition-all ${errors.firstName && touched.firstName ? 'border-theme-accent-red focus:ring-theme-focus-ring' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                    placeholder="John"
                    aria-invalid={errors.firstName && touched.firstName ? 'true' : 'false'}
                    aria-describedby={errors.firstName && touched.firstName ? 'firstName-error' : undefined}
                  />
                  {errors.firstName && touched.firstName && (
                    <p id="firstName-error" className="text-theme-accent-red mt-1 flex items-center text-sm">
                      <XCircle className="mr-1 h-4 w-4" />
                      {errors.firstName}
                    </p>
                  )}
                </div>

                {/* Last Name */}
                <div>
                  <label htmlFor="lastName" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                    Last Name <span className="text-theme-accent-red">*</span>
                  </label>
                  <input
                    type="text"
                    id="lastName"
                    name="lastName"
                    maxLength={100}
                    value={formData.lastName}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    className={`form-input placeholder-theme-text-muted py-3 transition-all ${errors.lastName && touched.lastName ? 'border-theme-accent-red focus:ring-theme-focus-ring' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                    placeholder="Doe"
                    aria-invalid={errors.lastName && touched.lastName ? 'true' : 'false'}
                    aria-describedby={errors.lastName && touched.lastName ? 'lastName-error' : undefined}
                  />
                  {errors.lastName && touched.lastName && (
                    <p id="lastName-error" className="text-theme-accent-red mt-1 flex items-center text-sm">
                      <XCircle className="mr-1 h-4 w-4" />
                      {errors.lastName}
                    </p>
                  )}
                </div>
              </div>

              {/* Membership Number (Optional) */}
              <div className="mt-4">
                <label htmlFor="membershipNumber" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                  Membership Number <span className="text-theme-text-muted">(Optional)</span>
                </label>
                <input
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  type="text"
                  id="membershipNumber"
                  name="membershipNumber"
                  maxLength={50}
                  value={formData.membershipNumber}
                  onChange={handleChange}
                  className="form-input placeholder-theme-text-muted py-3 transition-all"
                  placeholder="e.g., FF-1234"
                  aria-describedby="membershipNumber-help"
                />
                {/* Blank is not "no number": with member numbers on, the server
                    gives this account the first one in the sequence. */}
                <p id="membershipNumber-help" className="text-theme-text-muted mt-1 text-xs">
                  Leave blank to be given the first number in your department&apos;s sequence, if you turned member
                  numbers on in the previous step.
                </p>
              </div>
            </div>

            {/* Account Credentials */}
            <div className="card p-6">
              <h3 className="text-theme-text-primary mb-4 text-xl font-bold">Account Credentials</h3>

              {/* Username */}
              <div className="mb-4">
                <label htmlFor="username" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                  Username <span className="text-theme-accent-red">*</span>
                </label>
                <input
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  type="text"
                  id="username"
                  name="username"
                  value={formData.username}
                  onChange={handleChange}
                  onBlur={handleBlur}
                  className={`form-input placeholder-theme-text-muted py-3 transition-all ${errors.username && touched.username ? 'border-theme-accent-red focus:ring-theme-focus-ring' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                  placeholder="johndoe"
                  autoComplete="username"
                  aria-invalid={errors.username && touched.username ? 'true' : 'false'}
                  aria-describedby={errors.username && touched.username ? 'username-error' : undefined}
                />
                {errors.username && touched.username && (
                  <p id="username-error" className="text-theme-accent-red mt-1 flex items-center text-sm">
                    <XCircle className="mr-1 h-4 w-4" />
                    {errors.username}
                  </p>
                )}
              </div>

              {/* Email */}
              <div className="mb-4">
                <label htmlFor="email" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                  Email Address <span className="text-theme-accent-red">*</span>
                </label>
                <input
                  type="email"
                  id="email"
                  name="email"
                  value={formData.email}
                  onChange={handleChange}
                  onBlur={handleBlur}
                  className={`form-input placeholder-theme-text-muted py-3 transition-all ${errors.email && touched.email ? 'border-theme-accent-red focus:ring-theme-focus-ring' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                  placeholder="itmanager@example.com"
                  autoComplete="email"
                  aria-invalid={errors.email && touched.email ? 'true' : 'false'}
                  aria-describedby={errors.email && touched.email ? 'email-error' : undefined}
                />
                {errors.email && touched.email && (
                  <p id="email-error" className="text-theme-accent-red mt-1 flex items-center text-sm">
                    <XCircle className="mr-1 h-4 w-4" />
                    {errors.email}
                  </p>
                )}
              </div>

              {/* Password */}
              <div className="mb-4">
                <label htmlFor="password" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                  Password <span className="text-theme-accent-red">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    id="password"
                    name="password"
                    value={formData.password}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    className={`form-input placeholder-theme-text-muted py-3 pr-12 transition-all ${errors.password && touched.password ? 'border-theme-accent-red focus:ring-theme-focus-ring' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                    placeholder="Enter a strong password"
                    autoComplete="new-password"
                    aria-invalid={errors.password && touched.password ? 'true' : 'false'}
                    aria-describedby="password-requirements password-error"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone touch:right-0.5 absolute top-1/2 right-3 -translate-y-1/2 transition-colors"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
                {errors.password && touched.password && (
                  <p id="password-error" className="text-theme-accent-red mt-1 flex items-center text-sm">
                    <XCircle className="mr-1 h-4 w-4" />
                    {errors.password}
                  </p>
                )}

                {/* Password Strength Indicators */}
                <div id="password-requirements" className="mt-3 space-y-2">
                  <div className="flex items-center text-sm">
                    {passwordStrength.checks.length ? (
                      <CheckCircle aria-hidden="true" className="text-theme-accent-green mr-2 h-4 w-4" />
                    ) : (
                      <XCircle className="text-theme-text-muted mr-2 h-4 w-4" />
                    )}
                    <span
                      className={passwordStrength.checks.length ? 'text-theme-accent-green' : 'text-theme-text-muted'}
                    >
                      At least 12 characters
                    </span>
                  </div>
                  <div className="flex items-center text-sm">
                    {passwordStrength.checks.uppercase ? (
                      <CheckCircle aria-hidden="true" className="text-theme-accent-green mr-2 h-4 w-4" />
                    ) : (
                      <XCircle className="text-theme-text-muted mr-2 h-4 w-4" />
                    )}
                    <span
                      className={
                        passwordStrength.checks.uppercase ? 'text-theme-accent-green' : 'text-theme-text-muted'
                      }
                    >
                      One uppercase letter
                    </span>
                  </div>
                  <div className="flex items-center text-sm">
                    {passwordStrength.checks.lowercase ? (
                      <CheckCircle aria-hidden="true" className="text-theme-accent-green mr-2 h-4 w-4" />
                    ) : (
                      <XCircle className="text-theme-text-muted mr-2 h-4 w-4" />
                    )}
                    <span
                      className={
                        passwordStrength.checks.lowercase ? 'text-theme-accent-green' : 'text-theme-text-muted'
                      }
                    >
                      One lowercase letter
                    </span>
                  </div>
                  <div className="flex items-center text-sm">
                    {passwordStrength.checks.number ? (
                      <CheckCircle aria-hidden="true" className="text-theme-accent-green mr-2 h-4 w-4" />
                    ) : (
                      <XCircle className="text-theme-text-muted mr-2 h-4 w-4" />
                    )}
                    <span
                      className={passwordStrength.checks.number ? 'text-theme-accent-green' : 'text-theme-text-muted'}
                    >
                      One number
                    </span>
                  </div>
                  <div className="flex items-center text-sm">
                    {passwordStrength.checks.special ? (
                      <CheckCircle aria-hidden="true" className="text-theme-accent-green mr-2 h-4 w-4" />
                    ) : (
                      <XCircle className="text-theme-text-muted mr-2 h-4 w-4" />
                    )}
                    <span
                      className={passwordStrength.checks.special ? 'text-theme-accent-green' : 'text-theme-text-muted'}
                    >
                      One special character (!@#$%^&*...)
                    </span>
                  </div>
                  <div className="flex items-center text-sm">
                    {passwordStrength.checks.noSequence ? (
                      <CheckCircle aria-hidden="true" className="text-theme-accent-green mr-2 h-4 w-4" />
                    ) : (
                      <XCircle className="text-theme-text-muted mr-2 h-4 w-4" />
                    )}
                    <span
                      className={
                        passwordStrength.checks.noSequence ? 'text-theme-accent-green' : 'text-theme-text-muted'
                      }
                    >
                      No runs like 123, abc or qwerty
                    </span>
                  </div>
                  <div className="flex items-center text-sm">
                    {passwordStrength.checks.noRepeat ? (
                      <CheckCircle aria-hidden="true" className="text-theme-accent-green mr-2 h-4 w-4" />
                    ) : (
                      <XCircle className="text-theme-text-muted mr-2 h-4 w-4" />
                    )}
                    <span
                      className={passwordStrength.checks.noRepeat ? 'text-theme-accent-green' : 'text-theme-text-muted'}
                    >
                      No character three times in a row (aaa)
                    </span>
                  </div>
                </div>
              </div>

              {/* Confirm Password */}
              <div>
                <label htmlFor="confirmPassword" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                  Confirm Password <span className="text-theme-accent-red">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    id="confirmPassword"
                    name="confirmPassword"
                    value={formData.confirmPassword}
                    onChange={handleChange}
                    onBlur={handleBlur}
                    className={`form-input placeholder-theme-text-muted py-3 pr-12 transition-all ${errors.confirmPassword && touched.confirmPassword ? 'border-theme-accent-red focus:ring-theme-focus-ring' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                    placeholder="Re-enter your password"
                    autoComplete="new-password"
                    aria-invalid={errors.confirmPassword && touched.confirmPassword ? 'true' : 'false'}
                    aria-describedby={
                      errors.confirmPassword && touched.confirmPassword ? 'confirmPassword-error' : undefined
                    }
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone touch:right-0.5 absolute top-1/2 right-3 -translate-y-1/2 transition-colors"
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                  >
                    {showConfirmPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
                {errors.confirmPassword && touched.confirmPassword && (
                  <p id="confirmPassword-error" className="text-theme-accent-red mt-1 flex items-center text-sm">
                    <XCircle className="mr-1 h-4 w-4" />
                    {errors.confirmPassword}
                  </p>
                )}
                {!errors.confirmPassword &&
                  formData.confirmPassword &&
                  formData.password === formData.confirmPassword && (
                    <p className="text-theme-accent-green mt-1 flex items-center text-sm">
                      <CheckCircle className="mr-1 h-4 w-4" />
                      Passwords match
                    </p>
                  )}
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
                      void handleSubmit({ preventDefault: () => {} } as React.FormEvent);
                    }}
                    onDismiss={clearError}
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={!isFormValid || isSaving}
                className={`w-full rounded-lg px-8 py-4 text-lg font-semibold transition-all duration-300 ${
                  isFormValid && !isSaving
                    ? 'transform bg-linear-to-r from-red-700 to-orange-700 text-white shadow-lg hover:scale-105 hover:from-red-800 hover:to-orange-800 hover:shadow-xl'
                    : 'bg-theme-surface text-theme-text-muted cursor-not-allowed'
                }`}
              >
                {isSaving ? 'Creating System Owner Account...' : 'Create Account & Continue'}
              </button>

              {/* Help Text */}
              <p className="text-theme-text-muted mt-4 text-center text-sm">
                You'll be signed in automatically and continue with {nextStepName('system_owner')}
              </p>

              <ProgressIndicator step="system_owner" className="border-theme-nav-border mt-6 border-t pt-6" />
              <AutoSaveNotification showTimestamp lastSaved={lastSaved} className="mt-4" />
            </div>
          </form>
        </div>
      </main>

      {/* Footer with Department Name and Copyright */}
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

// Backward-compatible alias
export const AdminUserCreation = SystemOwnerCreation;

export default SystemOwnerCreation;
