const zone = 'America/New_York';
const dateKey = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
});
const clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' });
const dateLabel = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const $ = id => document.getElementById(id);
let month = new Date(Date.UTC(2026, 11, 1));
let slots = [];
let selectedDay;
let selectedSlot;
let slotError = false;
let submitting = false;
let adminData;
let adminLoading = false;
let adminBusy = false;

const dayOf = slot => dateKey.format(new Date(slot.starts_at));
const longDate = day => dateLabel.format(new Date(day + 'T12:00:00Z'));
const message = (id, text = '') => { $(id).textContent = text; };

function timeRange(slot) {
  const start = new Date(slot.starts_at);
  const end = new Date(start.getTime() + 15 * 60 * 1000);
  const startPeriod = clock.formatToParts(start).find(part => part.type === 'dayPeriod')?.value;
  const endPeriod = clock.formatToParts(end).find(part => part.type === 'dayPeriod')?.value;
  const from = startPeriod === endPeriod
    ? clock.formatToParts(start).filter(part => part.type !== 'dayPeriod').map(part => part.value).join('').trim()
    : clock.format(start);
  return `${from}–${clock.format(end)}`;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action) {
  const node = element('button', text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

async function api(action, params = {}) {
  const post = action && action !== 'admin';
  let response;
  try {
    response = await fetch('/api/cookies' + (action === 'admin' ? '?view=admin' : ''), {
      credentials: 'same-origin',
      ...(post && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...params }) })
    });
  } catch {
    throw new Error('Couldn’t reach the booking site. Check your connection and try again.');
  }
  const result = await response.json().catch(() => undefined);
  if (!response.ok || result === undefined) {
    const error = new Error(result?.message || 'Something went wrong. Try again in a moment.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function changeMonth(offset) {
  month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + offset, 1));
  const prefix = month.toISOString().slice(0, 7);
  const first = slots.find(slot => dayOf(slot).startsWith(prefix));
  selectedDay = first ? dayOf(first) : undefined;
  selectedSlot = undefined;
  renderCalendar();
  renderTimes(true);
}

function renderCalendar(focusDay) {
  message('month-title', monthLabel.format(month));
  const calendar = $('calendar');
  const year = month.getUTCFullYear();
  const monthNumber = month.getUTCMonth();
  const prefix = month.toISOString().slice(0, 7);
  const days = new Set(slots.map(dayOf));
  const cells = Array.from({ length: month.getUTCDay() }, () => element('span'));
  for (let day = 1; day <= new Date(Date.UTC(year, monthNumber + 1, 0)).getUTCDate(); day++) {
    const key = `${prefix}-${String(day).padStart(2, '0')}`;
    const cell = button(day, () => {
      if (selectedDay !== key) selectedSlot = undefined;
      selectedDay = key;
      message('friend-message');
      renderCalendar(key);
      renderTimes(true);
    });
    cell.dataset.date = key;
    cell.disabled = !days.has(key);
    cell.classList.toggle('available', !cell.disabled);
    cell.setAttribute('aria-label', longDate(key));
    cell.setAttribute('aria-pressed', String(key === selectedDay));
    cells.push(cell);
  }
  calendar.replaceChildren(...cells);
  if (focusDay) cells.find(cell => cell.dataset.date === focusDay)?.focus({ preventScroll: true });
}

function renderTimes(resetScroll = false) {
  const times = $('times');
  const matches = slots.filter(slot => dayOf(slot) === selectedDay);
  message('selected-date', selectedDay ? longDate(selectedDay) : '');
  const cells = matches.map(slot => {
    const cell = button(timeRange(slot), () => {
      selectedSlot = slot;
      message('friend-message');
      for (const sibling of times.children) sibling.setAttribute('aria-pressed', String(sibling === cell));
      $('book-button').disabled = submitting;
    });
    cell.setAttribute('aria-pressed', String(selectedSlot?.id === slot.id));
    return cell;
  });
  if (!cells.length) {
    const text = slotError ? 'Delivery times are unavailable right now.'
      : slots.length ? 'Choose an available date on the calendar.' : 'There are no delivery times available right now.';
    cells.push(element('p', text));
  }
  times.replaceChildren(...cells);
  if (resetScroll) times.scrollTop = 0;
  $('book-button').disabled = !selectedSlot || submitting;
}

async function loadSlots({ initial = false } = {}) {
  try {
    slots = await api();
    slotError = false;
    const prefix = month.toISOString().slice(0, 7);
    if (!slots.some(slot => dayOf(slot) === selectedDay)) {
      const available = slots.find(slot => dayOf(slot).startsWith(prefix)) || (initial ? slots[0] : undefined);
      selectedDay = available ? dayOf(available) : undefined;
      if (initial && selectedDay && !selectedDay.startsWith(prefix)) month = new Date(selectedDay.slice(0, 7) + '-01T00:00:00Z');
    }
    selectedSlot = slots.find(slot => slot.id === selectedSlot?.id);
  } catch {
    slotError = true;
    slots = [];
    selectedSlot = undefined;
  }
  $('retry-slots').hidden = !slotError;
  renderCalendar();
  renderTimes();
}

$('prev').onclick = () => changeMonth(-1);
$('next').onclick = () => changeMonth(1);
$('retry-slots').onclick = () => loadSlots({ initial: true });
$('booking-form').onsubmit = async event => {
  event.preventDefault();
  if (!selectedSlot || submitting) return;
  const slot = selectedSlot;
  const address = $('delivery-address').value.trim();
  submitting = true;
  $('book-button').disabled = true;
  message('friend-message', 'Booking your delivery…');
  try {
    await api('book', { slot: slot.id, name: $('guest-name').value, address, notes: $('notes').value });
    $('booking-form').reset();
    selectedSlot = undefined;
    message('friend-message', 'Delivery booked.');
    message('confirmed-time', `I’ll drop off your cookies on ${longDate(dayOf(slot))}, ${timeRange(slot)} Eastern.`);
    message('confirmed-address', address);
    if (!$('public-view').hidden) {
      $('help-dialog').close();
      $('confirmation').showModal();
    }
    await loadSlots();
  } catch (error) {
    message('friend-message', error.message);
    if (error.status === 409) await loadSlots();
  } finally {
    submitting = false;
    $('book-button').disabled = !selectedSlot;
  }
};
$('confirmation').addEventListener('close', () => $('delivery-title').focus());

function renderAdmin() {
  $('login-form').hidden = Boolean(adminData) || adminLoading;
  $('dashboard').hidden = !adminData;
  if (!adminData) {
    $('bookings').replaceChildren();
    $('admin-slots').replaceChildren();
    $('slot-day').replaceChildren();
    message('booking-count');
    return;
  }
  const { bookings, slots: adminSlots } = adminData;
  const completed = bookings.filter(booking => booking.status === 'delivered').length;
  message('booking-count', `${bookings.length} ${bookings.length === 1 ? 'reservation' : 'reservations'} · ${completed} delivered`);

  const daySelect = $('slot-day');
  const days = [...new Set(adminSlots.map(dayOf))];
  const currentDay = daySelect.value;
  daySelect.replaceChildren(...days.map(day => new Option(longDate(day), day)));
  daySelect.disabled = !days.length;
  if (days.includes(currentDay)) daySelect.value = currentDay;
  const availabilityDate = $('availability-date');
  if (!availabilityDate.value) availabilityDate.value = daySelect.value || dateKey.format(new Date());
  renderAdminSlots();

  $('bookings').replaceChildren(...(bookings.length ? bookings.map(bookingCard) : [element('p', 'No reservations yet.')]));
}

function renderAdminSlots() {
  const booked = new Set(adminData.bookings.map(booking => booking.slot_id));
  const nodes = adminData.slots.filter(slot => dayOf(slot) === $('slot-day').value).map(slot => {
    const status = booked.has(slot.id) ? 'Booked' : slot.active ? 'Open' : 'Closed';
    const control = button(`${timeRange(slot)} · ${status}`, () => {
      runAdminAction('slot', { slot: slot.id, open: !slot.active }, slot.active ? 'Time closed.' : 'Time opened.', control);
    });
    control.dataset.open = String(slot.active);
    control.disabled = booked.has(slot.id);
    return control;
  });
  $('admin-slots').replaceChildren(...(nodes.length ? nodes : [element('p', 'Open a time range to add delivery windows.')]));
}

function bookingCard(booking) {
  const card = element('article', undefined, 'booking');
  card.append(element('strong', booking.guest_name));
  card.append(element('p', `${longDate(dayOf(booking))} · ${timeRange(booking)} Eastern`));
  card.append(element('p', booking.location || 'No delivery address on file.'));
  if (booking.notes) card.append(element('p', booking.notes));
  const completed = booking.status === 'delivered';
  const actions = element('div', undefined, 'booking-actions');
  const complete = button(completed ? 'Undo delivery' : 'Mark delivered', () =>
    runAdminAction('booking', { booking: booking.id, change: completed ? 'undo' : 'complete' },
      completed ? 'Delivery marked as pending.' : 'Marked as delivered.', complete));
  const cancel = button('Cancel reservation', () => {
    if (confirm(`Cancel the reservation for ${booking.guest_name}?`)) {
      runAdminAction('booking', { booking: booking.id, change: 'cancel' }, 'Reservation canceled.', cancel);
    }
  });
  actions.append(complete, cancel);
  card.append(actions);
  return card;
}

function showAdminError(error) {
  if (error.status === 401) {
    adminData = undefined;
    renderAdmin();
  }
  message('admin-message', error.message);
}

async function loadAdmin() {
  if (adminLoading || adminBusy) return;
  adminLoading = true;
  renderAdmin();
  try {
    adminData = await api('admin');
  } catch (error) {
    adminData = undefined;
    if (error.status !== 401) showAdminError(error);
  } finally {
    adminLoading = false;
    renderAdmin();
  }
}

async function runAdminAction(action, params, success, control) {
  if (adminBusy) return;
  adminBusy = true;
  if (control) control.disabled = true;
  message('admin-message', 'Saving…');
  try {
    await api(action, params);
    adminData = await api('admin');
    renderAdmin();
    message('admin-message', success);
    await loadSlots();
  } catch (error) {
    showAdminError(error);
  } finally {
    if (control) control.disabled = false;
    adminBusy = false;
  }
}

$('login-form').onsubmit = async event => {
  event.preventDefault();
  if (adminBusy) return;
  adminBusy = true;
  event.submitter.disabled = true;
  const password = $('password').value;
  $('password').value = '';
  message('admin-message', 'Signing in…');
  try {
    adminData = await api('login', { password });
    renderAdmin();
    message('admin-message');
    $('admin-title').focus();
  } catch (error) {
    showAdminError(error);
    $('password').focus();
  } finally {
    event.submitter.disabled = false;
    adminBusy = false;
  }
};
$('logout').onclick = async () => {
  if (adminBusy) return;
  adminBusy = true;
  try {
    await api('logout');
    adminData = undefined;
    renderAdmin();
    message('admin-message', 'Signed out.');
    $('password').focus();
  } catch (error) {
    showAdminError(error);
  } finally {
    adminBusy = false;
  }
};
$('availability-form').onsubmit = event => {
  event.preventDefault();
  const open = event.submitter.value === 'open';
  runAdminAction('availability', {
    date: $('availability-date').value,
    start: $('availability-start').value,
    end: $('availability-end').value,
    open
  }, open ? 'Delivery times opened.' : 'Delivery times closed.', event.submitter);
};
$('slot-day').onchange = renderAdminSlots;

const helpDialog = $('help-dialog');
$('help-button').onclick = () => helpDialog.showModal();

function route() {
  const admin = location.hash === '#admin';
  $('help-button').setAttribute('aria-label', admin ? 'Admin help' : 'Delivery help');
  message('help-title', admin ? 'How to use the delivery dashboard' : 'How to book a delivery');
  $('delivery-help').hidden = admin;
  $('admin-help').hidden = !admin;
  $('admin').hidden = !admin;
  $('public-view').hidden = admin;
  if (admin) {
    $('admin-link').setAttribute('aria-current', 'page');
    message('admin-message');
    loadAdmin();
    $('admin-title').focus({ preventScroll: true });
  } else {
    $('admin-link').removeAttribute('aria-current');
    if (['#delivery', '#pickup'].includes(location.hash)) $('delivery').scrollIntoView();
    if (location.hash === '#home') $('home').scrollIntoView();
  }
}

window.addEventListener('hashchange', route);
route();
renderCalendar();
$('times').textContent = 'Loading delivery times…';
loadSlots({ initial: true });
