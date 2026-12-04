const project = (process.env.SUPABASE_URL || 'https://wqtpckrjyymaylzccuzf.supabase.co').replace(/\/(rest\/v1\/?)?$/, '');
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_EYdCSUwNS4km8pBAxAUmng_QK6o37ha';
const adminEmail = process.env.COOKIE_ADMIN_EMAIL || 'cookie-admin@example.com';
const sessionCookie = 'cookie_admin';

function json(data, status = 200, cookie) {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  if (cookie) headers.set('Set-Cookie', cookie);
  return Response.json(data, { status, headers });
}

function cookie(value, maxAge, request) {
  const secure = process.env.VERCEL || new URL(request.url).protocol === 'https:';
  return `${sessionCookie}=${value}; Max-Age=${maxAge}; Path=/api/cookies; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

function session(request) {
  const token = request.headers.get('cookie')?.match(/(?:^|;\s*)cookie_admin=([\w.-]+)(?=;|$)/)?.[1];
  return token || '';
}

async function supabase(path, { token, body, method = 'POST' } = {}) {
  const headers = { apikey: publishableKey, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(project + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  });
  return { ok: response.ok, status: response.status, data: await response.json().catch(() => null) };
}

function rpc(name, body = {}, token) {
  return supabase(`/rest/v1/rpc/${name}`, { body, token });
}

function rpcResponse(result, fallback) {
  if (result.ok) return json(result.data);
  if ([401, 403].includes(result.status) || result.data?.code === '42501') {
    return json({ message: 'Sign in to continue.' }, 401);
  }
  const code = result.data?.code;
  if (['22023', '22007', '22008', '22P02', '23505', 'P0001'].includes(code)) {
    const message = ['22023', 'P0001'].includes(code) ? result.data.message : fallback;
    return json({ message }, code === '23505' ? 409 : 400);
  }
  return json({ message: fallback }, 503);
}

async function login(request, password) {
  if (typeof password !== 'string' || !password || password.length > 128) {
    return json({ message: 'Enter your admin password.' }, 400);
  }
  const auth = await supabase('/auth/v1/token?grant_type=password', { body: { email: adminEmail, password } });
  if (auth.status === 429) return json({ message: 'Too many tries. Wait a little and try again.' }, 429);
  if (auth.status >= 500) return json({ message: 'Sign-in is unavailable. Try again in a moment.' }, 503);
  const token = auth.data?.access_token;
  if (!auth.ok || !token) return json({ message: 'That password didn’t work.' }, 401);
  const overview = await rpc('cookie_admin_overview', {}, token);
  if (!overview.ok) {
    await supabase('/auth/v1/logout?scope=local', { token });
    return rpcResponse(overview, 'The dashboard is unavailable. Try again in a moment.');
  }
  return json(overview.data, 200, cookie(token, Math.min(auth.data.expires_in || 3600, 3600), request));
}

export async function handleCookies(request) {
  try {
    const url = new URL(request.url);
    const token = session(request);

    if (request.method === 'GET') {
      if (url.searchParams.get('view') === 'admin') {
        if (!token) return json({ message: 'Sign in to continue.' }, 401);
        return rpcResponse(await rpc('cookie_admin_overview', {}, token), 'Couldn’t load the dashboard. Try again.');
      }
      const result = await rpc('available_cookie_slots');
      return result.ok
        ? json(result.data.filter(slot => {
            const start = new Date(slot.starts_at);
            return start < new Date('2026-12-06T05:00:00Z') || start >= new Date('2026-12-07T05:00:00Z');
          }))
        : json({ message: 'Couldn’t load delivery times. Refresh to try again.' }, 503);
    }
    if (request.method !== 'POST') return json({ message: 'Method unavailable.' }, 405);

    const host = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const origin = process.env.APP_ORIGIN || (host ? `https://${host}` : url.origin);
    if (request.headers.get('origin') !== origin) return json({ message: 'Open the booking site and try again.' }, 403);
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      return json({ message: 'Use the booking form to continue.' }, 415);
    }
    const content = await request.text();
    if (content.length > 6000) return json({ message: 'This request is too long.' }, 413);
    let input;
    try {
      input = JSON.parse(content);
    } catch {
      return json({ message: 'Couldn’t read this request.' }, 400);
    }
    if (!input || typeof input !== 'object') return json({ message: 'Couldn’t read this request.' }, 400);

    switch (input.action) {
      case 'login':
        return await login(request, input.password);
      case 'logout': {
        if (token) {
          const result = await supabase('/auth/v1/logout?scope=local', { token });
          if (!result.ok && ![401, 403].includes(result.status)) {
            return json({ message: 'Couldn’t sign out. Try again.' }, 503);
          }
        }
        return json(null, 200, cookie('', 0, request));
      }
      case 'book': {
        if (!Number.isSafeInteger(input.slot) || typeof input.name !== 'string' || typeof input.notes !== 'string') {
          return json({ message: 'Check your name, notes and delivery time.' }, 400);
        }
        const address = typeof input.address === 'string' ? input.address.trim() : '';
        if (address.length < 3 || address.length > 240) {
          return json({ message: 'Enter a delivery address or location.' }, 400);
        }
        const result = await rpc('book_cookie_delivery', {
          p_slot_id: input.slot, p_name: input.name, p_location: address, p_notes: input.notes
        });
        return rpcResponse(result, 'Couldn’t reserve that delivery time. Check the calendar and try again.');
      }
    }

    if (!token) return json({ message: 'Sign in to continue.' }, 401);
    switch (input.action) {
      case 'availability':
        return rpcResponse(await rpc('set_cookie_availability', {
          p_date: input.date, p_start: input.start, p_end: input.end, p_open: input.open
        }, token), 'Check the date and time range, then try again.');
      case 'slot':
        return rpcResponse(await rpc('set_cookie_slot', {
          p_slot_id: input.slot, p_open: input.open
        }, token), 'Couldn’t change that time. Try again.');
      case 'booking':
        return rpcResponse(await rpc('manage_cookie_booking', {
          p_booking_id: input.booking, p_action: input.change
        }, token), 'Couldn’t update that booking. Try again.');
      default:
        return json({ message: 'Choose an action and try again.' }, 400);
    }
  } catch {
    return json({ message: 'The booking service is unavailable. Try again in a moment.' }, 503);
  }
}

export default { fetch: handleCookies };
