import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  isAppError,
  toAppError,
  getErrorDetail,
  getErrorMessage,
  getActionFailureMessage,
  getLoadFailureMessage,
  getSaveFailureMessage,
  isNetworkError,
  isNonRetryableHttpError,
} from './errorHandling';
import type { AppError } from './errorHandling';

describe('errorHandling', () => {
  // ---- isAppError ----

  describe('isAppError', () => {
    it('returns true for a plain object with a message string', () => {
      expect(isAppError({ message: 'Something went wrong' })).toBe(true);
    });

    it('returns true for an AppError with all optional fields', () => {
      const error: AppError = {
        message: 'Forbidden',
        code: 'FORBIDDEN',
        status: 403,
        details: { resource: 'users' },
      };
      expect(isAppError(error)).toBe(true);
    });

    it('returns false for null', () => {
      expect(isAppError(null)).toBe(false);
    });

    it('returns false for undefined', () => {
      expect(isAppError(undefined)).toBe(false);
    });

    it('returns false for a string', () => {
      expect(isAppError('error message')).toBe(false);
    });

    it('returns false for a number', () => {
      expect(isAppError(42)).toBe(false);
    });

    it('returns false for an object whose message is not a string', () => {
      expect(isAppError({ message: 123 })).toBe(false);
    });

    it('returns false for an object without a message property', () => {
      expect(isAppError({ code: 'ERR' })).toBe(false);
    });

    it('returns true for an Error instance (has message string)', () => {
      // Error instances have a string `message` property and are objects,
      // so isAppError returns true for them by design.
      expect(isAppError(new Error('fail'))).toBe(true);
    });
  });

  // ---- toAppError ----

  describe('toAppError', () => {
    it('carries a 429 Retry-After header into details', () => {
      // W02-2: the header never reached details, so the sign-in lockout
      // countdown ignored the server's wait.
      const result = toAppError({
        response: {
          data: { detail: 'Too many requests. Please try again later.' },
          status: 429,
          headers: { 'retry-after': '60' },
        },
      });

      expect(result.details?.retryAfter).toBe(60);
    });

    it('keeps body details alongside Retry-After', () => {
      const result = toAppError({
        response: {
          data: { detail: 'Slow down', details: { scope: 'login' } },
          status: 429,
          headers: { 'retry-after': '30' },
        },
      });

      expect(result.details).toEqual({ scope: 'login', retryAfter: 30 });
    });

    it('ignores Retry-After on anything but a 429, and ignores a malformed one', () => {
      expect(
        toAppError({ response: { data: { detail: 'Down' }, status: 503, headers: { 'retry-after': '5' } } }).details
      ).toBeUndefined();
      expect(
        toAppError({ response: { data: { detail: 'Slow' }, status: 429, headers: { 'retry-after': 'soon' } } }).details
      ).toBeUndefined();
    });

    it('handles Axios-like errors with response.data.detail', () => {
      const axiosError = {
        response: {
          data: { detail: 'Not authenticated' },
          status: 401,
          statusText: 'Unauthorized',
        },
      };

      const result = toAppError(axiosError);

      expect(result.message).toBe('Not authenticated');
      expect(result.status).toBe(401);
    });

    it('handles Axios-like errors with response.data.message', () => {
      const axiosError = {
        response: {
          data: { message: 'Validation failed', code: 'VALIDATION_ERROR', details: { field: 'email' } },
          status: 422,
          statusText: 'Unprocessable Entity',
        },
      };

      const result = toAppError(axiosError);

      expect(result.message).toBe('Validation failed');
      expect(result.code).toBe('VALIDATION_ERROR');
      expect(result.status).toBe(422);
      expect(result.details).toEqual({ field: 'email' });
    });

    it('handles FastAPI 422 array-format detail (validation errors)', () => {
      // FastAPI returns 422 errors as { detail: [{ loc: [...], msg: "..." }] }
      const axiosError = {
        response: {
          data: {
            detail: [
              { loc: ['body', 'email'], msg: 'field required', type: 'value_error.missing' },
              {
                loc: ['body', 'name'],
                msg: 'ensure this value has at least 1 characters',
                type: 'value_error.any_str.min_length',
              },
            ],
          },
          status: 422,
          statusText: 'Unprocessable Entity',
        },
      };

      const result = toAppError(axiosError);

      // The detail array should be serialized into a readable message
      expect(result.status).toBe(422);
      expect(result.message).toBeTypeOf('string');
      // Should not be "Request failed" - should extract something from the array
      expect(result.message).not.toBe('Request failed');
    });

    // Regression: main.py's RequestValidationError handler rewrites Pydantic's
    // {loc, msg} into {field, message}, so reading only the Pydantic spelling
    // rendered every field error as a bare "Invalid value". A CSV member import
    // surfaced 50 rows of "Invalid value. Invalid value" with no field named.
    it('reads the {field, message} 422 shape the API actually returns', () => {
      const axiosError = {
        response: {
          data: {
            detail: [
              { field: 'date_of_birth', message: 'Invalid date format.' },
              { field: 'emergency_contacts.0.email', message: 'Invalid value.' },
            ],
          },
          status: 422,
          statusText: 'Unprocessable Entity',
        },
      };

      const result = toAppError(axiosError);

      expect(result.status).toBe(422);
      expect(result.message).toBe('Date of birth: Invalid date format. Emergency contacts email: Invalid value.');
    });

    it('does not double the period on messages that already carry one', () => {
      const axiosError = {
        response: {
          data: {
            detail: [
              { field: 'a', message: 'Invalid value.' },
              { field: 'b', message: 'Invalid value.' },
            ],
          },
          status: 422,
        },
      };

      expect(toAppError(axiosError).message).not.toContain('..');
    });

    it('omits the "request" placeholder the API uses for unattributed errors', () => {
      const axiosError = {
        response: {
          data: { detail: [{ field: 'request', message: 'Invalid value.' }] },
          status: 422,
        },
      };

      expect(toAppError(axiosError).message).toBe('Invalid value.');
    });

    it('names the field for a Pydantic-shaped 422 that bypasses the handler', () => {
      const axiosError = {
        response: {
          data: { detail: [{ loc: ['body', 'email'], msg: 'field required' }] },
          status: 422,
        },
      };

      expect(toAppError(axiosError).message).toBe('Email: field required.');
    });

    it('extracts the message from a structured object detail (not "[object Object]")', () => {
      // Some endpoints raise HTTPException with a dict detail, e.g. a 409
      // { message, ... }. toAppError must surface the message string.
      const axiosError = {
        response: {
          data: {
            detail: {
              message: 'A previously archived member matches this prospect.',
              warning_type: 'archived_match',
            },
          },
          status: 409,
          statusText: 'Conflict',
        },
      };

      const result = toAppError(axiosError);

      expect(result.status).toBe(409);
      expect(result.message).toBe('A previously archived member matches this prospect.');
      expect(result.message).not.toContain('[object Object]');
    });

    it('falls back cleanly when an object detail has no message', () => {
      const axiosError = {
        response: {
          data: { detail: { warning_type: 'x' }, message: 'top-level message' },
          status: 400,
          statusText: 'Bad Request',
        },
      };

      const result = toAppError(axiosError);

      // No detail.message -> falls through to data.message.
      expect(result.message).toBe('top-level message');
      expect(result.message).not.toContain('[object Object]');
    });

    it('handles Axios network error (request but no response)', () => {
      const axiosError = {
        message: 'Network Error',
        request: {},
        // No response property
      };

      const result = toAppError(axiosError);
      expect(result.message).toBeTypeOf('string');
    });

    it('uses statusText when no data detail or message', () => {
      const axiosError = {
        response: {
          data: {},
          status: 500,
          statusText: 'Internal Server Error',
        },
      };

      const result = toAppError(axiosError);
      expect(result.message).toBe('Internal Server Error');
    });

    it('defaults to "Request failed" when response has no useful data', () => {
      const axiosError = {
        response: {
          data: {},
          status: 500,
        },
      };

      const result = toAppError(axiosError);
      expect(result.message).toBe('Request failed');
    });

    it('handles standard Error objects', () => {
      const error = new Error('Something broke');
      const result = toAppError(error);

      expect(result.message).toBe('Something broke');
      expect(result.details).toBeDefined();
      expect(result.details?.name).toBe('Error');
      // Stack is intentionally omitted to avoid leaking file paths or PHI
      expect(result.details?.stack).toBeUndefined();
    });

    it('handles TypeError objects', () => {
      const error = new TypeError('Cannot read property');
      const result = toAppError(error);

      expect(result.message).toBe('Cannot read property');
      expect(result.details?.name).toBe('TypeError');
    });

    it('handles string errors', () => {
      const result = toAppError('Something happened');
      expect(result.message).toBe('Something happened');
    });

    it('handles unknown error types (e.g. number)', () => {
      const result = toAppError(42);
      expect(result.message).toBe('An unknown error occurred');
      expect(result.details).toEqual({ error: '42' });
    });

    it('handles unknown error types (e.g. boolean)', () => {
      const result = toAppError(false);
      expect(result.message).toBe('An unknown error occurred');
      expect(result.details).toEqual({ error: 'false' });
    });

    it('handles null', () => {
      const result = toAppError(null);
      expect(result.message).toBe('An unknown error occurred');
    });

    it('handles undefined', () => {
      const result = toAppError(undefined);
      expect(result.message).toBe('An unknown error occurred');
    });

    it('passes through AppError-like plain objects (not Error, not Axios) as-is', () => {
      // A plain object with message that is NOT an Error and has no response
      // Note: because isAppError is checked after Error, this path only
      // triggers for plain objects that are not Error instances.
      const plainError = { message: 'plain error', code: 'PLAIN' };
      const result = toAppError(plainError);
      expect(result.message).toBe('plain error');
      expect(result.code).toBe('PLAIN');
    });

    it('Axios-like error takes precedence over Error instance check', () => {
      // An object that is both an Error and has a response property
      const hybridError = new Error('Network Error') as Error & {
        response: { data: { detail: string }; status: number };
      };
      hybridError.response = {
        data: { detail: 'Server unavailable' },
        status: 503,
      };

      const result = toAppError(hybridError);
      // The response branch is checked first, so it wins
      expect(result.message).toBe('Server unavailable');
      expect(result.status).toBe(503);
    });
  });

  // ---- getErrorMessage ----

  describe('getErrorMessage', () => {
    it('extracts message from an Error instance', () => {
      expect(getErrorMessage(new Error('Boom'))).toBe('Boom');
    });

    it('extracts message from an Axios-like error', () => {
      const axiosError = {
        response: { data: { detail: 'Token expired' }, status: 401 },
      };
      expect(getErrorMessage(axiosError)).toBe('Token expired');
    });

    it('extracts message from a string error', () => {
      expect(getErrorMessage('string error')).toBe('string error');
    });

    it('extracts message from an AppError object', () => {
      expect(getErrorMessage({ message: 'App error' })).toBe('App error');
    });

    it('uses default fallback for unknown errors', () => {
      expect(getErrorMessage(null)).toBe('An unknown error occurred');
    });

    it('uses provided fallback when toAppError yields an empty message', () => {
      // Construct an AppError-like object with an empty message string.
      // A plain object with message: '' is not an Error and has no response,
      // so toAppError's isAppError path returns it as-is with an empty message.
      const emptyError = { message: '' };
      expect(getErrorMessage(emptyError, 'Custom fallback')).toBe('Custom fallback');
    });

    it('returns the default fallback string when no custom fallback is provided and message is empty', () => {
      const emptyError = { message: '' };
      expect(getErrorMessage(emptyError)).toBe('An error occurred');
    });

    it('appends the backend support code so members can quote it to IT', () => {
      const axiosError = {
        response: {
          data: { detail: 'Could not validate credentials', code: 'LB-AUTH-002' },
          status: 401,
        },
      };
      expect(getErrorMessage(axiosError)).toBe('Could not validate credentials (Error code: LB-AUTH-002)');
    });

    it('appends no code suffix when the response carries none', () => {
      const axiosError = {
        response: { data: { detail: 'Not found' }, status: 404 },
      };
      expect(getErrorMessage(axiosError)).toBe('Not found');
    });

    it('returns "Request failed" for axios-like error with all empty strings', () => {
      // When detail, message, and statusText are all empty strings,
      // the || chain in toAppError falls through to "Request failed".
      const axiosError = {
        response: { data: { detail: '', message: '' }, statusText: '' },
      };
      expect(getErrorMessage(axiosError)).toBe('Request failed');
    });
  });
  // ---- getErrorDetail ----

  describe('getErrorDetail', () => {
    it('returns a string detail as it is', () => {
      expect(getErrorDetail({ response: { data: { detail: 'Title is already taken' } } })).toBe(
        'Title is already taken'
      );
    });

    it('renders a 422 detail array as text rather than handing back the objects', () => {
      // The shape that crashed the event form when rendered as a React child.
      const error = {
        response: {
          status: 422,
          data: {
            detail: [{ field: 'request', message: 'rsvp_deadline is required when requires_rsvp is True' }],
            code: 'LB-VAL-001',
          },
        },
      };
      expect(getErrorDetail(error)).toBe('rsvp_deadline is required when requires_rsvp is True.');
    });

    it('names the field of a validation entry, in either spelling', () => {
      const error = {
        response: {
          data: {
            detail: [
              { field: 'title', message: 'Field required' },
              { loc: ['body', 'end_datetime'], msg: 'Invalid date' },
            ],
          },
        },
      };
      expect(getErrorDetail(error)).toBe('Title: Field required. End datetime: Invalid date.');
    });

    // W42-7: the toast named a column, "charge_amount: Value is out of the allowed range."
    it('labels the field rather than showing its API name', () => {
      const error = {
        response: { data: { detail: [{ field: 'charge_amount', message: 'Value is out of the allowed range.' }] } },
      };
      expect(getErrorDetail(error)).toBe('Charge amount: Value is out of the allowed range.');
    });

    // W40-8: "expected_return_at: expected_return_at must be in the future."
    it('does not repeat a field the message already names', () => {
      const error = {
        response: {
          data: { detail: [{ field: 'expected_return_at', message: 'expected_return_at must be in the future.' }] },
        },
      };
      expect(getErrorDetail(error)).toBe('Expected return must be in the future.');
    });

    it('labels a camelCase field and drops a trailing id', () => {
      const error = {
        response: {
          data: {
            detail: [
              { field: 'unitNumber', message: 'Value is too long.' },
              { field: 'category_id', message: 'Invalid ID format.' },
            ],
          },
        },
      };
      expect(getErrorDetail(error)).toBe('Unit number: Value is too long. Category: Invalid ID format.');
    });

    it('replaces only the whole field name, not a longer name that starts with it', () => {
      const error = {
        response: { data: { detail: [{ field: 'unit_no', message: 'Both unit_nos and unit_no are set.' }] } },
      };
      expect(getErrorDetail(error)).toBe('Both unit_nos and unit no are set.');
    });

    it("surfaces a structured detail's message", () => {
      expect(getErrorDetail({ response: { data: { detail: { message: 'Seat already taken', seat: 3 } } } })).toBe(
        'Seat already taken'
      );
    });

    it('returns undefined when the server gave no detail, so the caller keeps its own wording', () => {
      expect(getErrorDetail({ response: { data: {}, statusText: 'Bad Request' } })).toBeUndefined();
      expect(getErrorDetail({ response: { data: { detail: '' } } })).toBeUndefined();
      expect(getErrorDetail({ response: { data: { detail: [] } } })).toBeUndefined();
      expect(getErrorDetail({ response: { data: { detail: { reason: 'no message key' } } } })).toBeUndefined();
    });

    it('returns undefined for anything that is not an HTTP error', () => {
      expect(getErrorDetail(new Error('Boom'))).toBeUndefined();
      expect(getErrorDetail('string error')).toBeUndefined();
      expect(getErrorDetail(null)).toBeUndefined();
      expect(getErrorDetail({ response: null })).toBeUndefined();
    });
  });

  // ---- isNetworkError ----

  describe('isNetworkError', () => {
    const setOnline = (value: boolean) => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('is false when the server answered, whatever it said', () => {
      setOnline(true);
      expect(isNetworkError({ response: { status: 422, data: { detail: 'Invalid' } } })).toBe(false);
      expect(isNetworkError({ response: { status: 403, data: {} } })).toBe(false);
      expect(isNetworkError({ response: { status: 500, data: {} } })).toBe(false);
    });

    it('is true for the axios transport failure codes', () => {
      setOnline(true);
      expect(isNetworkError({ code: 'ERR_NETWORK', message: 'Network Error' })).toBe(true);
      expect(isNetworkError({ code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' })).toBe(true);
      expect(isNetworkError({ code: 'ETIMEDOUT' })).toBe(true);
    });

    it('is true for a request that was sent but never answered', () => {
      setOnline(true);
      expect(isNetworkError({ request: {}, message: 'Network Error' })).toBe(true);
    });

    it('is true for any failure raised while the browser reports itself offline', () => {
      setOnline(false);
      expect(isNetworkError(new Error('whatever'))).toBe(true);
    });

    it('does not classify a programming error as a connectivity blip', () => {
      setOnline(true);
      expect(isNetworkError(new TypeError('x is not a function'))).toBe(false);
      expect(isNetworkError('a string')).toBe(false);
      expect(isNetworkError(null)).toBe(false);
      expect(isNetworkError(undefined)).toBe(false);
    });

    it('treats a 4xx as a rejection even when it also carries a request object', () => {
      setOnline(true);
      expect(isNetworkError({ request: {}, response: { status: 400, data: {} } })).toBe(false);
    });
  });

  describe('isNonRetryableHttpError', () => {
    it('identifies explicit permanent client rejections', () => {
      expect(isNonRetryableHttpError({ response: { status: 400 } })).toBe(true);
      expect(isNonRetryableHttpError({ response: { status: 403 } })).toBe(true);
      expect(isNonRetryableHttpError({ response: { status: 422 } })).toBe(true);
    });

    it('retains transient failures for later retry', () => {
      expect(isNonRetryableHttpError({ code: 'ETIMEDOUT' })).toBe(false);
      expect(isNonRetryableHttpError({ response: { status: 500 } })).toBe(false);
      expect(isNonRetryableHttpError({ response: { status: 503 } })).toBe(false);
      expect(isNonRetryableHttpError({ response: { status: 408 } })).toBe(false);
      expect(isNonRetryableHttpError({ response: { status: 425 } })).toBe(false);
      expect(isNonRetryableHttpError({ response: { status: 429 } })).toBe(false);
    });

    it('treats an ended session as about the session, not the payload', () => {
      // An expired sign-in, or a spent CSRF token, is refused before the server
      // reads the body: the same request is accepted after the next sign-in.
      expect(isNonRetryableHttpError({ response: { status: 401 } })).toBe(false);
      expect(isNonRetryableHttpError({ response: { status: 403, data: { code: 'LB-AUTH-008' } } })).toBe(false);
      expect(isNonRetryableHttpError({ response: { status: 403, data: { code: 'LB-AUTH-009' } } })).toBe(false);
      expect(isNonRetryableHttpError({ response: { status: 403, data: { code: 'LB-PERM-001' } } })).toBe(true);
    });
  });
  describe('getActionFailureMessage', () => {
    const http = (status: number, data: Record<string, unknown> = {}) => ({ response: { status, data } });

    it('blames the connection only when nothing came back', () => {
      expect(
        getActionFailureMessage({ request: {}, code: 'ERR_NETWORK', message: 'Network Error' }, 'delete the document')
      ).toBe('Could not delete the document. Check your connection and try again.');
    });

    it('shows the explanation of a server fault that a retry cannot fix', () => {
      const message = getActionFailureMessage(
        http(500, { detail: "This file can't be opened: it could not be decrypted.", code: 'LB-DOC-002' }),
        'download the document'
      );
      expect(message).toContain("This file can't be opened: it could not be decrypted.");
      expect(message).not.toContain('Try again');
    });

    it('says the server failed, with the support code, on a 5xx', () => {
      expect(
        getActionFailureMessage(
          http(500, { detail: 'Internal server error', code: 'LB-SYS-001' }),
          'delete the document'
        )
      ).toBe(
        'Could not delete the document: the server hit a problem on its end. Try again in a moment. If it keeps happening, tell IT (Error code: LB-SYS-001).'
      );
    });

    it('says permission is missing on a 403, with the server’s reason', () => {
      expect(
        getActionFailureMessage(
          http(403, { detail: 'That position carries more than you hold.' }),
          'remove the position'
        )
      ).toBe(
        'You do not have permission to remove the position. That position carries more than you hold. Ask an administrator if you need to.'
      );
    });

    it('passes a refusal through as the server wrote it', () => {
      expect(
        getActionFailureMessage(http(409, { detail: 'This meeting has approved minutes.' }), 'delete the meeting')
      ).toBe('This meeting has approved minutes.');
    });

    it('keeps a developer message off screen when the page itself failed', () => {
      expect(getActionFailureMessage(new TypeError('blob is undefined'), 'download the document')).toBe(
        'Could not download the document. Try again, and if it keeps happening, tell IT.'
      );
    });
  });

  describe('getLoadFailureMessage', () => {
    const http = (status: number, data: Record<string, unknown> = {}) => ({ response: { status, data } });

    it('blames the connection only when nothing came back', () => {
      expect(
        getLoadFailureMessage({ request: {}, code: 'ERR_NETWORK', message: 'Network Error' }, 'members and positions')
      ).toBe('Could not load members and positions. Check your connection and refresh the page.');
    });

    it('says the server failed, with the support code, on a 5xx', () => {
      const message = getLoadFailureMessage(
        http(500, { detail: 'Internal server error', code: 'LB-SYS-001' }),
        'members and positions'
      );

      expect(message).toBe(
        'Could not load members and positions: the server hit a problem on its end. Refresh the page in a moment. If it keeps happening, tell IT (Error code: LB-SYS-001).'
      );
      expect(message).not.toContain('connection');
    });

    it('says permission is missing on a 403, with the server’s reason', () => {
      expect(getLoadFailureMessage(http(403, { detail: 'Requires positions.view.' }), 'members and positions')).toBe(
        'You do not have permission to see members and positions. Requires positions.view. Ask an administrator if you need it.'
      );
    });

    it('keeps a developer message off screen when the page itself failed', () => {
      const message = getLoadFailureMessage(
        new TypeError('The training dashboard response was not a summary'),
        'the dashboard'
      );

      expect(message).toBe('Could not load the dashboard. Refresh the page, and if it keeps happening, tell IT.');
    });

    it('passes any other answer through as the server wrote it', () => {
      expect(getLoadFailureMessage(http(404, { detail: 'Organization not found' }), 'members and positions')).toBe(
        'Organization not found'
      );
    });
  });

  describe('getSaveFailureMessage', () => {
    it('names the action, reassures, and keeps the support code on a server fault', () => {
      const message = getSaveFailureMessage(
        { message: 'An unexpected error occurred', status: 500, code: 'LB-API-500' },
        'save the purchase request'
      );

      expect(message).toContain('Could not save the purchase request');
      expect(message).toContain('try again');
      expect(message).toContain('LB-API-500');
      expect(message).not.toContain('An unexpected error occurred');
    });

    it('omits the code clause when the server sent none', () => {
      const message = getSaveFailureMessage({ message: 'boom', status: 502 }, 'save the purchase request');

      expect(message).toContain('tell IT.');
      expect(message).not.toContain('Error code');
    });

    it('passes a specific client error through untouched', () => {
      expect(
        getSaveFailureMessage(
          { message: 'Title is required', status: 422, code: 'LB-API-422' },
          'save the purchase request'
        )
      ).toBe('Title is required (Error code: LB-API-422)');
    });

    it('falls back to the action when the error has no status or message', () => {
      expect(getSaveFailureMessage({ message: '' }, 'save the purchase request')).toBe(
        'Could not save the purchase request'
      );
    });
  });
});

describe('the reference on a server fault', () => {
  const serverFault = {
    response: {
      status: 500,
      data: { detail: 'Internal server error', code: 'LB-SYS-001', reference: '3f2a9c1e44aa0b12' },
    },
  };

  it('is read from the response and shown beside the code', () => {
    expect(toAppError(serverFault).reference).toBe('3f2a9c1e44aa0b12');
    expect(getErrorMessage(serverFault)).toBe(
      'Internal server error (Error code: LB-SYS-001, reference 3f2a9c1e44aa0b12)'
    );
  });

  it('reaches the save, load and action messages too', () => {
    for (const message of [
      getSaveFailureMessage(serverFault, 'save the request'),
      getLoadFailureMessage(serverFault, 'requests'),
      getActionFailureMessage(serverFault, 'delete the request'),
    ]) {
      expect(message).toContain('(Error code: LB-SYS-001, reference 3f2a9c1e44aa0b12)');
    }
  });

  it('leaves a response without one as it was', () => {
    const refusal = { response: { status: 403, data: { detail: 'Not allowed', code: 'LB-AUTH-003' } } };
    expect(getErrorMessage(refusal)).toBe('Not allowed (Error code: LB-AUTH-003)');
  });
});
