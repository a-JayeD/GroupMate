/**
 * Tiny Fetch API wrapper for talking to the ProjectMate backend.
 * - Sends and receives JSON.
 * - Turns server errors into `ApiError` with a friendly message.
 * - Redirects to login when the session has expired.
 */
export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request(method, url, body, { redirectOn401 = true } = {}) {
  const options = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
  if (body instanceof FormData) {
    options.body = body; // the browser sets the multipart Content-Type
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new ApiError('Could not reach ProjectMate. Check your internet connection and try again.', 0, 'NETWORK');
  }

  let data = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && redirectOn401 && !location.pathname.startsWith('/login')) {
      location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
    }
    if (response.status === 403 && data?.code === 'PROFILE_INCOMPLETE' && !location.pathname.startsWith('/complete-profile')) {
      location.href = '/complete-profile';
    }
    const message = data?.error || (response.status >= 500 ? 'Something went wrong on our side. Please try again.' : 'Request failed.');
    throw new ApiError(message, response.status, data?.code);
  }
  return data;
}

export const api = {
  get: (url, opts) => request('GET', url, undefined, opts),
  post: (url, body = {}, opts) => request('POST', url, body, opts),
  put: (url, body = {}, opts) => request('PUT', url, body, opts),
  del: (url, opts) => request('DELETE', url, undefined, opts),
  upload: (url, formData, opts) => request('POST', url, formData, opts),
};

// ---------------------------------------------------------------------
// Reference data (courses, terms, faculty, supervisors) — loaded once per tab.
// This is the single place the frontend gets course data from.
// ---------------------------------------------------------------------
let catalogPromise = null;

export function getCatalog() {
  if (!catalogPromise) {
    const cached = sessionStorage.getItem('pm.catalog');
    if (cached) {
      try {
        const { at, data } = JSON.parse(cached);
        if (Date.now() - at < 10 * 60 * 1000) catalogPromise = Promise.resolve(data);
      } catch {
        /* ignore broken cache */
      }
    }
    if (!catalogPromise) {
      catalogPromise = api.get('/api/catalog').then((data) => {
        sessionStorage.setItem('pm.catalog', JSON.stringify({ at: Date.now(), data }));
        return data;
      });
      catalogPromise.catch(() => {
        catalogPromise = null;
      });
    }
  }
  return catalogPromise;
}

let configPromise = null;
export function getPublicConfig() {
  if (!configPromise) {
    configPromise = api.get('/api/config', { redirectOn401: false }).catch(() => ({}));
  }
  return configPromise;
}
