import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { createClient } from '@supabase/supabase-js';

const app = express();
const port = Number(process.env.PORT || 3001);
const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const database = supabaseUrl && serviceRoleKey
  ? createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
  : null;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_request, response) => {
  response.json({ status: 'ok', supabase: Boolean(database) });
});

const requireDatabase = (_request, response, next) => {
  if (!database) {
    response.status(503).json({ error: 'Supabase is not configured on the server.' });
    return;
  }
  next();
};

const requireUser = async (request, response, next) => {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) {
    response.status(401).json({ error: 'Sign in to continue.' });
    return;
  }
  const { data, error } = await database.auth.getUser(token);
  if (error || !data.user) {
    response.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    return;
  }
  const { data: profile, error: profileError } = await database
    .from('profiles')
    .select('id, role, email')
    .eq('id', data.user.id)
    .single();
  if (profileError) {
    response.status(403).json({ error: 'Could not load your account profile.' });
    return;
  }
  request.user = data.user;
  request.profile = profile;
  next();
};

const attachDesignLinks = async (orders) => Promise.all(orders.map(async (order) => {
  if (!order.design_file_path) return order;
  const { data, error } = await database.storage
    .from('design-files')
    .createSignedUrl(order.design_file_path, 60 * 15);
  if (error) throw error;
  return { ...order, design_url: data.signedUrl };
}));

app.get('/api/orders', requireDatabase, requireUser, async (request, response) => {
  let query = database.from('design_orders').select('*').order('created_at', { ascending: false });
  if (request.profile.role === 'seller') {
    query = query.or(`status.eq.submitted,seller_id.eq.${request.user.id}`);
  } else {
    query = query.eq('owner_id', request.user.id);
  }
  const { data, error } = await query;
  if (error) {
    response.status(500).json({ error: 'Could not load print requests.' });
    return;
  }
  try {
    response.json({ orders: await attachDesignLinks(data), profile: request.profile });
  } catch {
    response.status(500).json({ error: 'Could not create secure links for the design files.' });
  }
});

app.patch('/api/profile/role', requireDatabase, requireUser, async (request, response) => {
  const { role } = request.body;
  if (!['customer', 'seller'].includes(role)) {
    response.status(400).json({ error: 'Choose either the client or maker role.' });
    return;
  }
  const { data, error } = await database
    .from('profiles')
    .update({ role })
    .eq('id', request.user.id)
    .select('id, role, email')
    .single();
  if (error) {
    response.status(500).json({ error: 'Could not change your account role.' });
    return;
  }
  response.json({ profile: data });
});

app.post('/api/orders', requireDatabase, requireUser, async (request, response) => {
  const { title, size, comment = '', file_path: filePath } = request.body;
  const fileOwner = typeof filePath === 'string' ? filePath.split('/')[0] : '';
  if (
    !title?.trim()
    || !['Small', 'Medium', 'Large'].includes(size)
    || typeof comment !== 'string'
    || comment.length > 1000
    || !filePath
    || fileOwner !== request.user.id
  ) {
    response.status(400).json({ error: 'Add a title and valid design details.' });
    return;
  }
  const { data, error } = await database
    .from('design_orders')
    .insert({
      owner_id: request.user.id,
      title: title.trim(),
      size,
      comment: comment.trim(),
      design_file_path: filePath,
      status: 'submitted',
    })
    .select('*')
    .single();
  if (error) {
    response.status(500).json({ error: 'Could not create your print request.' });
    return;
  }
  response.status(201).json({ order: data });
});

app.patch('/api/orders/:id/status', requireDatabase, requireUser, async (request, response) => {
  const { status } = request.body;
  if (request.profile.role !== 'seller') {
    response.status(403).json({ error: 'Only maker accounts can update an order.' });
    return;
  }
  if (!['accepted', 'printing', 'out_for_delivery', 'delivered'].includes(status)) {
    response.status(400).json({ error: 'That order status is not supported.' });
    return;
  }
  const { data: current, error: readError } = await database
    .from('design_orders')
    .select('id, status, seller_id')
    .eq('id', request.params.id)
    .maybeSingle();
  if (readError || !current) {
    response.status(404).json({ error: 'Print request not found.' });
    return;
  }
  const allowedNext = {
    submitted: 'accepted',
    accepted: 'printing',
    printing: 'out_for_delivery',
    out_for_delivery: 'delivered',
  };
  const canAccept = current.status === 'submitted'
    && current.seller_id === null
    && status === 'accepted';
  const canAdvance = current.seller_id === request.user.id
    && allowedNext[current.status] === status;
  if (!canAccept && !canAdvance) {
    response.status(409).json({ error: 'This request has already changed or cannot move to that status.' });
    return;
  }
  const update = { status };
  if (status === 'accepted') update.seller_id = request.user.id;
  let updateQuery = database
    .from('design_orders')
    .update(update)
    .eq('id', current.id)
    .eq('status', current.status);
  updateQuery = current.seller_id
    ? updateQuery.eq('seller_id', current.seller_id)
    : updateQuery.is('seller_id', null);
  const { data, error } = await updateQuery.select('*').maybeSingle();
  if (error) {
    response.status(500).json({ error: 'Could not update this print request.' });
    return;
  }
  if (!data) {
    response.status(409).json({ error: 'This request has already changed. Refresh and try again.' });
    return;
  }
  response.json({ order: data });
});

app.use(express.static('dist'));
app.listen(port, () => {
  console.log(`Layer API listening on http://localhost:${port}`);
});
