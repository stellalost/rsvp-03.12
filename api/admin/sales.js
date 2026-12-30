import { guard } from '../_lib.js';

const standard = ['ev_9625063', 'ev_9625491', 'ev_9625097', 'ev_9636343', 'ev_9744199', 'ev_9768734'];
const privateLinks = ['ev_9782603', 'ev_9783026', 'ev_9783029', 'ev_9783033', 'ev_9783094'];
const API = 'https://api.tickettailor.com/v1';

async function get(path) {
  const key = process.env.TICKET_TAILOR_API_KEY;
  if (!key) throw new Error('Ticket Tailor is not configured.');
  const url = /^https?:\/\//.test(path) ? path : `${API}/${path.replace(/^\/+/, '')}`;
  const response = await fetch(url, {
    headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` },
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(`Ticket Tailor ${new URL(url).pathname} returned ${response.status}: ${detail.message || detail.error || 'request failed'}`);
  }
  return response.json();
}

async function orders(eventId) {
  const all = [];
  let url = `orders?event_id=${encodeURIComponent(eventId)}&limit=100`;
  while (url) {
    const page = await get(url);
    all.push(...(page.data || []));
    url = page.links?.next || null;
  }
  return all;
}

export default async function handler(req, res) {
  if (!guard(req, res, 'GET', true)) return;
  try {
    const groups = await Promise.all([
      Promise.all(standard.map(async (id) => [id, await orders(id)])),
      Promise.all(privateLinks.map(async (id) => [id, await orders(id)])),
    ]);
    const now = new Date();
    const tickets = (order) => (order.issued_tickets || []).filter((ticket) => ticket.status === 'valid');
    const all = groups[0].flatMap(([, rows]) => rows);
    const standardTickets = all.flatMap(tickets);
    const isToday = (ticket) => new Date(ticket.created_at * 1000).toLocaleDateString('en-GB', { timeZone: 'Europe/London' }) === now.toLocaleDateString('en-GB', { timeZone: 'Europe/London' });
    const todayTickets = standardTickets.filter(isToday);
    const privateTickets = groups[1].flatMap(([, rows]) => rows.flatMap(tickets));
    const revenue = (rows) => rows.reduce((sum, ticket) => sum + Number(ticket.listed_price || 0) / Number(ticket.listed_currency?.base_multiplier || 100), 0);
    const byPrice = Object.fromEntries([25, 50, 75, 100, 125].map((price) => [price, { today: 0, todayRevenue: 0, total: 0, totalRevenue: 0 }]));
    for (const ticket of privateTickets) {
      const price = Number(ticket.listed_price) / Number(ticket.listed_currency?.base_multiplier || 100);
      if (!byPrice[price]) continue;
      byPrice[price].total++;
      byPrice[price].totalRevenue += price;
      if (isToday(ticket)) {
        byPrice[price].today++;
        byPrice[price].todayRevenue += price;
      }
    }
    res.json({
      today: todayTickets.length,
      todayRevenue: revenue(todayTickets),
      total: standardTickets.length,
      totalRevenue: revenue(standardTickets),
      privateToday: privateTickets.filter(isToday).length,
      privateTodayRevenue: revenue(privateTickets.filter(isToday)),
      privateTotal: privateTickets.length,
      privateTotalRevenue: revenue(privateTickets),
      privateByPrice: byPrice,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Ticket Tailor sales', error);
    res.status(502).json({ error: error.message || 'Could not load Ticket Tailor sales.' });
  }
}
